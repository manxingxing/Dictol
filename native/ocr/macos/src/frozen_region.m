#import "frozen_region.h"
#import "capture.h"
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

static NSError *selection_error(NSString *message) {
    return [NSError errorWithDomain:@"DictolFrozenRegion" code:1
                          userInfo:@{NSLocalizedDescriptionKey: message}];
}

@interface DictolFrozenDisplay : NSObject
@property(nonatomic) uint32_t identifier;
@property(nonatomic) NSRect frame;
@property(nonatomic) CGFloat scale;
@property(nonatomic) CGImageRef image;
@end

@implementation DictolFrozenDisplay
- (void)dealloc { if (_image) CGImageRelease(_image); }
@end

@interface DictolFrozenPanel : NSPanel
@end

@implementation DictolFrozenPanel
- (BOOL)canBecomeKeyWindow { return YES; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

@interface DictolFrozenSelection : NSObject
@property(atomic, getter=isCancelled) BOOL cancelled;
@property(nonatomic) CGFloat primaryTop;
@property(nonatomic, strong) NSArray<DictolFrozenPanel *> *panels;
@property(nonatomic, copy) void (^completion)(CGImageRef, CGRect, NSError *);
- (void)showDisplays:(NSArray<DictolFrozenDisplay *> *)displays;
- (void)selectRect:(NSRect)rect onDisplay:(DictolFrozenDisplay *)display;
- (void)finishWithImage:(CGImageRef)image bounds:(CGRect)bounds error:(NSError *)error;
- (void)cancel;
@end

@interface DictolFrozenSelectionView : NSView
@property(nonatomic, weak) DictolFrozenSelection *session;
@property(nonatomic, strong) DictolFrozenDisplay *display;
@property(nonatomic) BOOL dragging;
@property(nonatomic) NSPoint anchor;
@property(nonatomic) NSRect selection;
@end

@implementation DictolFrozenSelectionView
- (BOOL)isFlipped { return YES; }
- (BOOL)acceptsFirstResponder { return YES; }
- (BOOL)acceptsFirstMouse:(NSEvent *)event { return YES; }
- (void)resetCursorRects { [self addCursorRect:self.bounds cursor:NSCursor.crosshairCursor]; }

- (NSPoint)clampedLocation:(NSEvent *)event {
    NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
    return NSMakePoint(MAX(0, MIN(point.x, NSWidth(self.bounds))),
                       MAX(0, MIN(point.y, NSHeight(self.bounds))));
}

- (void)mouseDown:(NSEvent *)event {
    self.anchor = [self clampedLocation:event];
    self.selection = NSZeroRect;
    self.dragging = YES;
    self.needsDisplay = YES;
}

- (void)mouseDragged:(NSEvent *)event {
    if (!self.dragging) return;
    NSPoint point = [self clampedLocation:event];
    self.selection = NSMakeRect(MIN(self.anchor.x, point.x), MIN(self.anchor.y, point.y),
                                fabs(point.x - self.anchor.x), fabs(point.y - self.anchor.y));
    self.needsDisplay = YES;
}

- (void)mouseUp:(NSEvent *)event {
    if (!self.dragging) return;
    [self mouseDragged:event];
    self.dragging = NO;
    NSRect rect = self.selection;
    self.selection = NSZeroRect;
    self.needsDisplay = YES;
    if (rect.size.width >= 5 && rect.size.height >= 5) [self.session selectRect:rect onDisplay:self.display];
}

- (void)cancelOperation:(id)sender { [self.session cancel]; }
- (void)keyDown:(NSEvent *)event { [self interpretKeyEvents:@[event]]; }

- (void)drawRect:(NSRect)dirtyRect {
    NSRect selection = self.selection;
    NSBezierPath *mask = [NSBezierPath bezierPathWithRect:self.bounds];
    mask.windingRule = NSWindingRuleEvenOdd;
    if (!NSIsEmptyRect(selection)) [mask appendBezierPathWithRect:selection];
    [[NSColor colorWithSRGBRed:12/255.0 green:18/255.0 blue:25/255.0 alpha:0.20] setFill];
    [mask fill];
    if (!NSIsEmptyRect(selection)) {
        [[NSColor colorWithWhite:1 alpha:0.08] setFill];
        NSRectFillUsingOperation(selection, NSCompositingOperationSourceOver);
        if (selection.size.width >= 2 && selection.size.height >= 2) {
            NSBezierPath *border = [NSBezierPath bezierPathWithRect:NSInsetRect(selection, 1, 1)];
            border.lineWidth = 2;
            [[NSColor colorWithSRGBRed:196/255.0 green:201/255.0 blue:208/255.0 alpha:1] setStroke];
            [border stroke];
        }
    }
    if (!self.dragging) [self drawHint];
}

- (void)drawHint {
    NSString *text = @"拖动框选要翻译的文字 · Esc 取消";
    NSDictionary *attributes = @{NSFontAttributeName: [NSFont systemFontOfSize:13],
                                 NSForegroundColorAttributeName: NSColor.whiteColor};
    NSSize size = [text sizeWithAttributes:attributes];
    NSRect rect = NSMakeRect(round((NSWidth(self.bounds) - size.width - 30) / 2),
                             22, size.width + 30, ceil(size.height) + 18);
    [NSGraphicsContext saveGraphicsState];
    NSShadow *shadow = [NSShadow new];
    shadow.shadowOffset = NSMakeSize(0, -5);
    shadow.shadowBlurRadius = 18;
    shadow.shadowColor = [NSColor colorWithWhite:0 alpha:0.18];
    [shadow set];
    [[NSColor colorWithSRGBRed:25/255.0 green:27/255.0 blue:35/255.0 alpha:0.85] setFill];
    [[NSBezierPath bezierPathWithRoundedRect:rect xRadius:8 yRadius:8] fill];
    [NSGraphicsContext restoreGraphicsState];
    [text drawAtPoint:NSMakePoint(NSMinX(rect) + 15, NSMinY(rect) + 9) withAttributes:attributes];
}
@end

static DictolFrozenSelection *active_selection;

static dispatch_queue_t frozen_capture_queue(void) {
    static dispatch_queue_t queue;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        queue = dispatch_queue_create("dictol.frozen-screenshot", DISPATCH_QUEUE_SERIAL);
    });
    return queue;
}

// CGImage's crop retains its source. Render the selected pixels into independent storage
// so the full display buffers can go away before OCR starts.
CGImageRef crop_frozen_region(CGImageRef source, CGSize display_size, CGRect local_rect) {
    CGFloat scaleX = CGImageGetWidth(source) / display_size.width;
    CGFloat scaleY = CGImageGetHeight(source) / display_size.height;
    CGRect scaled = CGRectApplyAffineTransform(local_rect, CGAffineTransformMakeScale(scaleX, scaleY));
    CGRect extent = CGRectMake(0, 0, CGImageGetWidth(source), CGImageGetHeight(source));
    CGRect pixels = CGRectIntersection(CGRectIntegral(scaled), extent);
    if (pixels.size.width == CGImageGetWidth(source) && pixels.size.height == CGImageGetHeight(source))
        return CGImageRetain(source);
    CGImageRef crop = CGImageCreateWithImageInRect(source, pixels);
    if (!crop) return NULL;
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    size_t width = CGImageGetWidth(crop), height = CGImageGetHeight(crop);
    CGContextRef context = CGBitmapContextCreate(NULL, width, height, 8, 0, space, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(space);
    CGImageRef result = NULL;
    if (context) {
        CGContextSetBlendMode(context, kCGBlendModeCopy);
        CGContextDrawImage(context, CGRectMake(0, 0, width, height), crop);
        result = CGBitmapContextCreateImage(context);
        CGContextRelease(context);
    }
    CGImageRelease(crop);
    return result;
}

@implementation DictolFrozenSelection
- (void)showDisplays:(NSArray<DictolFrozenDisplay *> *)displays {
    NSMutableArray<DictolFrozenPanel *> *panels = [NSMutableArray arrayWithCapacity:displays.count];
    DictolFrozenPanel *keyPanel = nil;
    NSPoint pointer = NSEvent.mouseLocation;
    for (DictolFrozenDisplay *display in displays) {
        DictolFrozenPanel *panel = [[DictolFrozenPanel alloc] initWithContentRect:display.frame
            styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
            backing:NSBackingStoreBuffered defer:NO];
        panel.releasedWhenClosed = NO;
        panel.hidesOnDeactivate = NO;
        panel.level = NSScreenSaverWindowLevel;
        panel.animationBehavior = NSWindowAnimationBehaviorNone;
        panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
        panel.hasShadow = NO;

        NSRect bounds = NSMakeRect(0, 0, display.frame.size.width, display.frame.size.height);
        NSView *content = [[NSView alloc] initWithFrame:bounds];
        NSView *background = [[NSView alloc] initWithFrame:bounds];
        CALayer *backdrop = [CALayer layer];
        backdrop.frame = bounds;
        backdrop.contentsScale = display.scale;
        backdrop.contents = (__bridge id)display.image;
        background.layer = backdrop;
        background.wantsLayer = YES;
        [content addSubview:background];

        DictolFrozenSelectionView *view = [[DictolFrozenSelectionView alloc] initWithFrame:bounds];
        view.session = self;
        view.display = display;
        [content addSubview:view];
        panel.contentView = content;
        [panel makeFirstResponder:view];
        [panels addObject:panel];
        if (NSPointInRect(pointer, display.frame)) keyPanel = panel;
    }
    self.panels = panels;
    for (DictolFrozenPanel *panel in panels) [panel orderFrontRegardless];
    [(keyPanel ?: panels.firstObject) makeKeyWindow];
}

- (void)selectRect:(NSRect)rect onDisplay:(DictolFrozenDisplay *)display {
    CGImageRef image = crop_frozen_region(display.image, display.frame.size, rect);
    CGRect bounds = CGRectOffset(rect, NSMinX(display.frame), self.primaryTop - NSMaxY(display.frame));
    [self finishWithImage:image bounds:bounds error:image ? nil : selection_error(@"无法裁剪所选区域。")];
    if (image) CGImageRelease(image);
}

- (void)finishWithImage:(CGImageRef)image bounds:(CGRect)bounds error:(NSError *)error {
    if (active_selection != self) return;
    void (^completion)(CGImageRef, CGRect, NSError *) = self.completion;
    self.completion = nil;
    self.cancelled = YES;
    [NSNotificationCenter.defaultCenter removeObserver:self];
    for (DictolFrozenPanel *panel in self.panels) {
        [panel orderOut:nil];
        panel.contentView = nil;
        [panel close];
    }
    self.panels = nil;
    active_selection = nil;
    completion(image, bounds, error);
}

- (void)cancel { [self finishWithImage:NULL bounds:CGRectZero error:nil]; }
- (void)screenParametersChanged:(NSNotification *)notification { [self cancel]; }
@end

void select_frozen_region(void (^completion)(CGImageRef, CGRect, NSError *)) {
    if (active_selection) {
        completion(NULL, CGRectZero, selection_error(@"截图选区已打开。"));
        return;
    }
    NSArray<NSScreen *> *screens = NSScreen.screens;
    if (!screens.count) {
        completion(NULL, CGRectZero, selection_error(@"没有可用的显示器。"));
        return;
    }
    NSMutableArray<DictolFrozenDisplay *> *displays = [NSMutableArray arrayWithCapacity:screens.count];
    for (NSScreen *screen in screens) {
        NSNumber *identifier = screen.deviceDescription[@"NSScreenNumber"];
        if (!identifier) {
            completion(NULL, CGRectZero, selection_error(@"无法读取显示器标识。"));
            return;
        }
        DictolFrozenDisplay *display = [DictolFrozenDisplay new];
        display.identifier = identifier.unsignedIntValue;
        display.frame = screen.frame;
        display.scale = screen.backingScaleFactor;
        [displays addObject:display];
    }

    DictolFrozenSelection *session = [DictolFrozenSelection new];
    session.primaryTop = NSMaxY(screens.firstObject.frame);
    session.completion = completion;
    active_selection = session;
    [NSNotificationCenter.defaultCenter addObserver:session selector:@selector(screenParametersChanged:)
                                               name:NSApplicationDidChangeScreenParametersNotification object:nil];
    dispatch_async(frozen_capture_queue(), ^{
        @autoreleasepool {
            NSError *error = nil;
            for (DictolFrozenDisplay *display in displays) {
                if (session.isCancelled) return;
                display.image = capture_display(display.identifier, &error);
                if (!display.image) {
                    error = error ?: selection_error(@"无法截取显示器画面。");
                    break;
                }
            }
            dispatch_async(dispatch_get_main_queue(), ^{
                if (active_selection != session) return;
                if (error) [session finishWithImage:NULL bounds:CGRectZero error:error];
                else [session showDisplays:displays];
            });
        }
    });
}

void cancel_frozen_region(void) { [active_selection cancel]; }
