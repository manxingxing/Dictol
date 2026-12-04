#import <ApplicationServices/ApplicationServices.h>
#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#include <dispatch/dispatch.h>
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#import "editable_replacement.h"

static const NSUInteger DICTOL_REPLACEMENT_MAX_TEXT_LENGTH = 10000;
static const NSUInteger DICTOL_MAX_PASTEBOARD_BACKUP_BYTES = 32 * 1024 * 1024;
static const int64_t DICTOL_SYNTHETIC_EVENT_MARKER = 0x444943544F4CLL;
static const CGKeyCode DICTOL_KEY_ANSI_A = 0x00;
static const CGKeyCode DICTOL_KEY_ANSI_V = 0x09;

static void run_on_main(dispatch_block_t block) {
    if (pthread_main_np()) {
        block();
    } else {
        dispatch_sync(dispatch_get_main_queue(), block);
    }
}

static int copy_json_buffer(id value, uint8_t **output, size_t *output_length) {
    if (!output || !output_length) return 0;
    *output = NULL;
    *output_length = 0;
    NSData *json = [NSJSONSerialization dataWithJSONObject:value options:0 error:NULL];
    if (!json) return 0;
    uint8_t *bytes = malloc(json.length);
    if (!bytes) return 0;
    memcpy(bytes, json.bytes, json.length);
    *output = bytes;
    *output_length = json.length;
    return 1;
}

static NSString *trim_whitespace(NSString *text) {
    if (!text) return @"";
    return [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

// Pure helper: distinguish real content from placeholder or empty field.
static NSString *dictol_resolve_editable_content(NSString *rawValue,
                                                 NSNumber *characterCount,
                                                 NSString *placeholder,
                                                 NSString *documentText,
                                                 NSString **failure) {
    if (characterCount && characterCount.integerValue < 0) {
        if (failure) *failure = @"unreadable";
        return nil;
    }
    if (characterCount && characterCount.integerValue == 0) {
        if (failure) *failure = @"empty";
        return nil;
    }
    if (!characterCount && placeholder.length > 0 && rawValue && [rawValue isEqualToString:placeholder] &&
        (!documentText || [documentText isEqualToString:placeholder])) {
        if (failure) *failure = @"empty";
        return nil;
    }
    if (documentText) {
        if (documentText.length == 0 && characterCount && characterCount.integerValue > 0) {
            if (failure) *failure = @"unreadable";
            return nil;
        }
        if (trim_whitespace(documentText).length == 0) {
            if (failure) *failure = @"empty";
            return nil;
        }
        return documentText;
    }
    if (!rawValue) {
        if (failure) *failure = @"unreadable";
        return nil;
    }
    if (rawValue.length == 0 && characterCount && characterCount.integerValue > 0) {
        if (failure) *failure = @"unreadable";
        return nil;
    }
    if (trim_whitespace(rawValue).length == 0) {
        if (failure) *failure = @"empty";
        return nil;
    }
    return rawValue;
}

static NSString *dictol_normalize_verification_text(NSString *text) {
    if (!text) return @"";
    NSString *normalized = [text precomposedStringWithCanonicalMapping];
    normalized = [normalized stringByReplacingOccurrencesOfString:@"\r\n" withString:@"\n"];
    normalized = [normalized stringByReplacingOccurrencesOfString:@"\r" withString:@"\n"];
    return trim_whitespace(normalized);
}

static BOOL dictol_verify_replacement_write(NSString *translated,
                                            NSString *beforeValue,
                                            NSRange beforeRange,
                                            BOOL wholeInput,
                                            NSString *currentValue,
                                            NSString *currentDocument,
                                            NSString *windowText,
                                            NSString *expectedWindowText,
                                            NSInteger beforeCharCount,
                                            NSInteger currentCharCount) {
    NSString *expectedNormalized = dictol_normalize_verification_text(translated);
    if (expectedNormalized.length == 0) return NO;
    if (wholeInput) {
        if (currentValue && [dictol_normalize_verification_text(currentValue) isEqualToString:expectedNormalized]) {
            return YES;
        }
        if (currentDocument && [dictol_normalize_verification_text(currentDocument) isEqualToString:expectedNormalized]) {
            return YES;
        }
        return NO;
    }
    if (beforeValue && beforeRange.location != NSNotFound && NSMaxRange(beforeRange) <= beforeValue.length) {
        NSString *expectedDoc = [beforeValue stringByReplacingCharactersInRange:beforeRange withString:translated];
        NSString *expectedDocNorm = dictol_normalize_verification_text(expectedDoc);
        if (currentValue && [dictol_normalize_verification_text(currentValue) isEqualToString:expectedDocNorm]) {
            return YES;
        }
        if (currentDocument && [dictol_normalize_verification_text(currentDocument) isEqualToString:expectedDocNorm]) {
            return YES;
        }
    }
    if (!currentValue && !currentDocument && windowText && expectedWindowText &&
        beforeCharCount >= 0 && currentCharCount >= 0) {
        NSInteger expectedCount = beforeCharCount - (NSInteger)beforeRange.length + (NSInteger)translated.length;
        if (currentCharCount == expectedCount &&
            [dictol_normalize_verification_text(windowText) isEqualToString:dictol_normalize_verification_text(expectedWindowText)]) {
            return YES;
        }
    }
    return NO;
}

@interface DictolEditableSnapshot : NSObject
@property(nonatomic, copy) NSString *value;
@property(nonatomic) NSRange range;
@property(nonatomic) NSInteger nativeCharacterCount;
@property(nonatomic, copy) NSString *selectedText;
@property(nonatomic) BOOL usesTextMarkers;
@end

@implementation DictolEditableSnapshot
- (BOOL)matchesSnapshot:(DictolEditableSnapshot *)other {
    if (!other) return NO;
    return [self.value isEqualToString:other.value] &&
           NSEqualRanges(self.range, other.range) &&
           self.usesTextMarkers == other.usesTextMarkers;
}
- (NSString *)effectiveText {
    if (self.range.length == 0) return self.value ?: @"";
    if (self.selectedText) return self.selectedText;
    if (self.value && NSMaxRange(self.range) <= self.value.length) {
        return [self.value substringWithRange:self.range];
    }
    return @"";
}
@end

@interface DictolPasteboardSnapshot : NSObject
@property(nonatomic, strong) NSArray<NSDictionary<NSPasteboardType, NSData *> *> *items;
@end

@implementation DictolPasteboardSnapshot
+ (instancetype)captureFromItems:(NSArray *)items
                      typesBlock:(NSArray<NSPasteboardType> * (^)(id item))typesBlock
                       dataBlock:(NSData * (^)(id item, NSPasteboardType type))dataBlock {
    NSMutableArray *captured = [NSMutableArray array];
    NSUInteger totalBytes = 0;
    for (id item in items) {
        NSArray<NSPasteboardType> *types = typesBlock(item);
        if (types.count == 0) {
            return nil;
        }
        NSMutableDictionary<NSPasteboardType, NSData *> *entry = [NSMutableDictionary dictionary];
        for (NSPasteboardType type in types) {
            NSData *data = dataBlock(item, type);
            if (!data) {
                // Fail closed before clearContents so unreadable/promised formats are never dropped.
                return nil;
            }
            if (data.length > DICTOL_MAX_PASTEBOARD_BACKUP_BYTES - totalBytes) {
                return nil;
            }
            totalBytes += data.length;
            entry[type] = data;
        }
        [captured addObject:entry];
    }
    DictolPasteboardSnapshot *snapshot = [DictolPasteboardSnapshot new];
    snapshot.items = captured;
    return snapshot;
}

+ (instancetype)captureFromPasteboard:(NSPasteboard *)pasteboard {
    NSArray<NSPasteboardItem *> *items = pasteboard.pasteboardItems ?: @[];
    return [self captureFromItems:items
                       typesBlock:^NSArray<NSPasteboardType> *(id item) {
                           return ((NSPasteboardItem *)item).types;
                       }
                        dataBlock:^NSData *(id item, NSPasteboardType type) {
                            return [(NSPasteboardItem *)item dataForType:type];
                        }];
}

- (BOOL)restoreToPasteboard:(NSPasteboard *)pasteboard ifUnchangedSince:(NSInteger)expectedChangeCount {
    if (pasteboard.changeCount != expectedChangeCount) return NO;
    [pasteboard clearContents];
    NSMutableArray<NSPasteboardItem *> *restored = [NSMutableArray array];
    for (NSDictionary<NSPasteboardType, NSData *> *entry in self.items) {
        NSPasteboardItem *item = [NSPasteboardItem new];
        BOOL wroteAny = NO;
        for (NSPasteboardType type in entry) {
            if ([item setData:entry[type] forType:type]) wroteAny = YES;
        }
        if (wroteAny) [restored addObject:item];
    }
    if (restored.count > 0) [pasteboard writeObjects:restored];
    return YES;
}
@end

@interface DictolEditableSession : NSObject
@property(nonatomic, copy) NSString *sessionId;
@property(nonatomic) pid_t pid;
@property(nonatomic) AXUIElementRef element;
@property(nonatomic, strong) DictolEditableSnapshot *snapshot;
@property(nonatomic) BOOL selectedWholeField;
@property(nonatomic) BOOL enabledManualAccessibility;
@property(nonatomic) BOOL enabledEnhancedUI;
@end

@implementation DictolEditableSession
- (void)dealloc {
    if (_element) {
        CFRelease(_element);
        _element = NULL;
    }
}
@end

static pthread_mutex_t g_editable_session_lock = PTHREAD_MUTEX_INITIALIZER;
static DictolEditableSession *g_active_session = nil;

static void restore_temporary_ax_flags(pid_t pid, BOOL restoreManual, BOOL restoreEnhanced) {
    if (pid <= 0 || (!restoreManual && !restoreEnhanced)) return;
    AXUIElementRef app = AXUIElementCreateApplication(pid);
    if (!app) return;
    AXUIElementSetMessagingTimeout(app, 0.1f);
    if (restoreManual) {
        AXUIElementSetAttributeValue(app, CFSTR("AXManualAccessibility"), kCFBooleanFalse);
    }
    if (restoreEnhanced) {
        AXUIElementSetAttributeValue(app, CFSTR("AXEnhancedUserInterface"), kCFBooleanFalse);
    }
    CFRelease(app);
}

static void cleanup_session(DictolEditableSession *session) {
    if (!session) return;
    restore_temporary_ax_flags(session.pid, session.enabledManualAccessibility, session.enabledEnhancedUI);
}

static CFTypeRef copy_ax_attr(AXUIElementRef element, CFStringRef name) {
    CFTypeRef value = NULL;
    if (AXUIElementCopyAttributeValue(element, name, &value) != kAXErrorSuccess) {
        if (value) CFRelease(value);
        return NULL;
    }
    return value;
}

static NSString *copy_ax_string(AXUIElementRef element, CFStringRef name) {
    CFTypeRef value = copy_ax_attr(element, name);
    if (!value) return nil;
    if (CFGetTypeID(value) != CFStringGetTypeID()) {
        CFRelease(value);
        return nil;
    }
    return (__bridge_transfer NSString *)value;
}

static NSNumber *copy_ax_number(AXUIElementRef element, CFStringRef name) {
    CFTypeRef value = copy_ax_attr(element, name);
    if (!value) return nil;
    if (CFGetTypeID(value) == CFNumberGetTypeID() || CFGetTypeID(value) == CFBooleanGetTypeID()) {
        return (__bridge_transfer NSNumber *)value;
    }
    CFRelease(value);
    return nil;
}

static id copy_ax_param(AXUIElementRef element, CFStringRef name, CFTypeRef param) {
    CFTypeRef value = NULL;
    AXError err = AXUIElementCopyParameterizedAttributeValue(element, name, param, &value);
    id result = CFBridgingRelease(value);
    return err == kAXErrorSuccess ? result : nil;
}

static NSString *ax_string_for_range(AXUIElementRef element, NSRange range) {
    CFRange cfRange = CFRangeMake((CFIndex)range.location, (CFIndex)range.length);
    AXValueRef param = AXValueCreate(kAXValueCFRangeType, &cfRange);
    if (!param) return nil;
    id result = copy_ax_param(element, kAXStringForRangeParameterizedAttribute, param);
    CFRelease(param);
    return [result isKindOfClass:[NSString class]] ? (NSString *)result : nil;
}

static NSString *ax_text_for_marker_range(AXUIElementRef element, AXTextMarkerRangeRef range) {
    id result = copy_ax_param(element, kAXStringForTextMarkerRangeParameterizedAttribute, range);
    return [result isKindOfClass:[NSString class]] ? (NSString *)result : nil;
}

static BOOL marker_belongs_to_element(AXUIElementRef root, AXTextMarkerRef marker) {
    id node = copy_ax_param(root, kAXUIElementForTextMarkerParameterizedAttribute, marker);
    for (int depth = 0; depth < 16; depth++) {
        if (!node || CFGetTypeID((__bridge CFTypeRef)node) != AXUIElementGetTypeID()) return NO;
        AXUIElementRef current = (__bridge AXUIElementRef)node;
        if (CFEqual(current, root)) return YES;
        AXUIElementSetMessagingTimeout(current, 0.05f);
        CFTypeRef parent = copy_ax_attr(current, kAXParentAttribute);
        node = CFBridgingRelease(parent);
    }
    return NO;
}

static pid_t frontmost_pid(void) {
    NSRunningApplication *frontmost = [NSWorkspace sharedWorkspace].frontmostApplication;
    return frontmost ? frontmost.processIdentifier : 0;
}

static AXUIElementRef copy_focused_element_for_pid(pid_t pid, NSString **failure) {
    if (frontmost_pid() != pid) {
        if (failure) *failure = @"focus-changed";
        return NULL;
    }
    AXUIElementRef app = AXUIElementCreateApplication(pid);
    if (app) {
        AXUIElementSetMessagingTimeout(app, 0.5f);
        CFTypeRef focused = copy_ax_attr(app, kAXFocusedUIElementAttribute);
        CFRelease(app);
        if (focused && CFGetTypeID(focused) == AXUIElementGetTypeID()) {
            AXUIElementRef el = (AXUIElementRef)focused;
            AXUIElementSetMessagingTimeout(el, 0.5f);
            return el;
        }
        if (focused) CFRelease(focused);
    }
    AXUIElementRef systemWide = AXUIElementCreateSystemWide();
    if (systemWide) {
        AXUIElementSetMessagingTimeout(systemWide, 0.5f);
        CFTypeRef focused = copy_ax_attr(systemWide, kAXFocusedUIElementAttribute);
        CFRelease(systemWide);
        if (frontmost_pid() != pid) {
            if (focused) CFRelease(focused);
            if (failure) *failure = @"focus-changed";
            return NULL;
        }
        if (focused && CFGetTypeID(focused) == AXUIElementGetTypeID()) {
            pid_t owner = 0;
            if (AXUIElementGetPid((AXUIElementRef)focused, &owner) == kAXErrorSuccess && owner == pid) {
                AXUIElementRef el = (AXUIElementRef)focused;
                AXUIElementSetMessagingTimeout(el, 0.5f);
                return el;
            }
        }
        if (focused) CFRelease(focused);
    }
    if (failure) *failure = @"focus-unavailable";
    return NULL;
}

static BOOL is_allowed_editable_role(NSString *role) {
    return [role isEqualToString:(__bridge NSString *)kAXTextAreaRole] ||
           [role isEqualToString:(__bridge NSString *)kAXTextFieldRole] ||
           [role isEqualToString:(__bridge NSString *)kAXComboBoxRole];
}

static BOOL try_enable_ax_mode(pid_t pid, CFStringRef attr) {
    AXUIElementRef app = AXUIElementCreateApplication(pid);
    if (!app) return NO;
    AXUIElementSetMessagingTimeout(app, 0.1f);
    CFTypeRef existing = copy_ax_attr(app, attr);
    BOOL alreadyEnabled = NO;
    if (existing && CFGetTypeID(existing) == CFBooleanGetTypeID()) {
        alreadyEnabled = CFBooleanGetValue((CFBooleanRef)existing);
    }
    if (existing) CFRelease(existing);
    if (alreadyEnabled) {
        CFRelease(app);
        return NO;
    }
    // Electron/Chromium often expose AXManualAccessibility as write-only (copy returns NULL).
    AXError err = AXUIElementSetAttributeValue(app, attr, kCFBooleanTrue);
    CFRelease(app);
    return err == kAXErrorSuccess;
}

static DictolEditableSnapshot *read_range_snapshot(AXUIElementRef element, NSString **failure) {
    NSNumber *countNum = copy_ax_number(element, kAXNumberOfCharactersAttribute);
    if (countNum && countNum.integerValue == 0) {
        if (failure) *failure = @"empty";
        return nil;
    }
    NSString *rawValue = copy_ax_string(element, kAXValueAttribute);
    NSString *placeholder = copy_ax_string(element, kAXPlaceholderValueAttribute);
    NSInteger requestedLen = countNum ? countNum.integerValue : (NSInteger)rawValue.length;
    NSString *documentText = nil;
    if (requestedLen > 0 && (NSUInteger)requestedLen <= DICTOL_REPLACEMENT_MAX_TEXT_LENGTH + 1024) {
        documentText = ax_string_for_range(element, NSMakeRange(0, (NSUInteger)requestedLen));
    }
    NSString *contentFailure = nil;
    NSString *resolved = dictol_resolve_editable_content(rawValue, countNum, placeholder, documentText, &contentFailure);
    if (!resolved) {
        if (failure) *failure = contentFailure ?: @"unreadable";
        return nil;
    }

    CFTypeRef selAttr = copy_ax_attr(element, kAXSelectedTextRangeAttribute);
    if (!selAttr || CFGetTypeID(selAttr) != AXValueGetTypeID() ||
        AXValueGetType((AXValueRef)selAttr) != kAXValueCFRangeType) {
        if (selAttr) CFRelease(selAttr);
        if (failure) *failure = @"unreadable";
        return nil;
    }
    CFRange cfRange = CFRangeMake(0, 0);
    BOOL ok = AXValueGetValue((AXValueRef)selAttr, kAXValueCFRangeType, &cfRange);
    CFRelease(selAttr);
    if (!ok || cfRange.location < 0 || cfRange.length < 0) {
        if (failure) *failure = @"unreadable";
        return nil;
    }

    NSString *valueStr = rawValue ?: resolved;
    NSInteger coordLen = countNum ? countNum.integerValue : (NSInteger)valueStr.length;
    if (cfRange.location > coordLen || cfRange.length > coordLen - cfRange.location) {
        if (failure) *failure = @"unreadable";
        return nil;
    }

    NSRange nativeRange = NSMakeRange((NSUInteger)cfRange.location, (NSUInteger)cfRange.length);
    NSString *selectedText = nil;
    if (nativeRange.length > 0) {
        selectedText = ax_string_for_range(element, nativeRange) ?: copy_ax_string(element, kAXSelectedTextAttribute);
        if (!selectedText && NSMaxRange(nativeRange) > valueStr.length) {
            if (failure) *failure = @"unreadable";
            return nil;
        }
    }

    DictolEditableSnapshot *snap = [DictolEditableSnapshot new];
    snap.value = valueStr;
    snap.range = nativeRange;
    snap.nativeCharacterCount = countNum ? countNum.integerValue : -1;
    snap.selectedText = selectedText;
    snap.usesTextMarkers = NO;
    return snap;
}

static DictolEditableSnapshot *read_marker_snapshot(AXUIElementRef element, NSString **failure) {
    id fieldRangeObj = copy_ax_param(element, kAXTextMarkerRangeForUIElementParameterizedAttribute, element);
    if (!fieldRangeObj || CFGetTypeID((__bridge CFTypeRef)fieldRangeObj) != AXTextMarkerRangeGetTypeID()) {
        if (failure) *failure = @"unreadable";
        return nil;
    }
    AXTextMarkerRangeRef fieldRange = (__bridge AXTextMarkerRangeRef)fieldRangeObj;
    NSString *document = ax_text_for_marker_range(element, fieldRange);
    if (!document) {
        if (failure) *failure = @"unreadable";
        return nil;
    }
    NSString *placeholder = copy_ax_string(element, kAXPlaceholderValueAttribute);
    NSString *contentFailure = nil;
    if (!dictol_resolve_editable_content(document, nil, placeholder, document, &contentFailure)) {
        if (failure) *failure = contentFailure ?: @"unreadable";
        return nil;
    }

    CFTypeRef selMarkerAttr = copy_ax_attr(element, kAXSelectedTextMarkerRangeAttribute);
    if (!selMarkerAttr || CFGetTypeID(selMarkerAttr) != AXTextMarkerRangeGetTypeID()) {
        if (selMarkerAttr) CFRelease(selMarkerAttr);
        if (failure) *failure = @"unreadable";
        return nil;
    }
    AXTextMarkerRangeRef selRange = (AXTextMarkerRangeRef)selMarkerAttr;
    AXTextMarkerRef anchor = AXTextMarkerRangeCopyStartMarker(selRange);
    AXTextMarkerRef focus = AXTextMarkerRangeCopyEndMarker(selRange);
    CFRelease(selMarkerAttr);
    if (!anchor || !focus) {
        if (anchor) CFRelease(anchor);
        if (focus) CFRelease(focus);
        if (failure) *failure = @"unreadable";
        return nil;
    }
    BOOL inside = marker_belongs_to_element(element, anchor) && marker_belongs_to_element(element, focus);
    if (!inside) {
        CFRelease(anchor);
        CFRelease(focus);
        if (failure) *failure = @"unreadable";
        return nil;
    }
    NSArray *unordered = @[(__bridge id)anchor, (__bridge id)focus];
    id orderedObj = copy_ax_param(element, kAXTextMarkerRangeForUnorderedTextMarkersParameterizedAttribute,
                                  (__bridge CFArrayRef)unordered);
    CFRelease(anchor);
    CFRelease(focus);
    if (!orderedObj || CFGetTypeID((__bridge CFTypeRef)orderedObj) != AXTextMarkerRangeGetTypeID()) {
        if (failure) *failure = @"unreadable";
        return nil;
    }
    AXTextMarkerRangeRef ordered = (__bridge AXTextMarkerRangeRef)orderedObj;
    NSString *selected = ax_text_for_marker_range(element, ordered);
    AXTextMarkerRef fieldStart = AXTextMarkerRangeCopyStartMarker(fieldRange);
    AXTextMarkerRef fieldEnd = AXTextMarkerRangeCopyEndMarker(fieldRange);
    AXTextMarkerRef selStart = AXTextMarkerRangeCopyStartMarker(ordered);
    AXTextMarkerRef selEnd = AXTextMarkerRangeCopyEndMarker(ordered);
    AXTextMarkerRangeRef prefixRange = (fieldStart && selStart) ? AXTextMarkerRangeCreate(NULL, fieldStart, selStart) : NULL;
    AXTextMarkerRangeRef suffixRange = (selEnd && fieldEnd) ? AXTextMarkerRangeCreate(NULL, selEnd, fieldEnd) : NULL;
    if (fieldStart) CFRelease(fieldStart);
    if (fieldEnd) CFRelease(fieldEnd);
    if (selStart) CFRelease(selStart);
    if (selEnd) CFRelease(selEnd);

    NSString *prefix = prefixRange ? ax_text_for_marker_range(element, prefixRange) : nil;
    NSString *suffix = suffixRange ? ax_text_for_marker_range(element, suffixRange) : nil;
    if (prefixRange) CFRelease(prefixRange);
    if (suffixRange) CFRelease(suffixRange);

    if (!selected || !prefix || !suffix) {
        if (failure) *failure = @"unreadable";
        return nil;
    }
    NSString *reconstructed = [NSString stringWithFormat:@"%@%@%@", prefix, selected, suffix];
    if (![reconstructed isEqualToString:document]) {
        if (failure) *failure = @"unreadable";
        return nil;
    }

    DictolEditableSnapshot *snap = [DictolEditableSnapshot new];
    snap.value = document;
    snap.range = NSMakeRange(prefix.length, selected.length);
    snap.nativeCharacterCount = (NSInteger)document.length;
    snap.selectedText = selected.length > 0 ? selected : nil;
    snap.usesTextMarkers = YES;
    return snap;
}

static DictolEditableSnapshot *read_snapshot(AXUIElementRef element, NSNumber *forceTextMarkers, NSString **failure) {
    if (forceTextMarkers && forceTextMarkers.boolValue) {
        return read_marker_snapshot(element, failure);
    }
    NSString *rangeFailure = nil;
    DictolEditableSnapshot *snap = read_range_snapshot(element, &rangeFailure);
    if (snap) return snap;
    if (!forceTextMarkers && [rangeFailure isEqualToString:@"unreadable"]) {
        return read_marker_snapshot(element, failure);
    }
    if (failure) *failure = rangeFailure ?: @"unreadable";
    return nil;
}

static BOOL post_command_key(pid_t pid, CGKeyCode keyCode) {
    CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateCombinedSessionState);
    if (!source) return NO;
    CGEventRef down = CGEventCreateKeyboardEvent(source, keyCode, true);
    CGEventRef up = CGEventCreateKeyboardEvent(source, keyCode, false);
    CFRelease(source);
    if (!down || !up) {
        if (down) CFRelease(down);
        if (up) CFRelease(up);
        return NO;
    }
    CGEventSetFlags(down, kCGEventFlagMaskCommand);
    CGEventSetFlags(up, kCGEventFlagMaskCommand);
    CGEventSetIntegerValueField(down, kCGEventSourceUserData, DICTOL_SYNTHETIC_EVENT_MARKER);
    CGEventSetIntegerValueField(up, kCGEventSourceUserData, DICTOL_SYNTHETIC_EVENT_MARKER);
    CGEventPostToPid(pid, down);
    CGEventPostToPid(pid, up);
    CFRelease(down);
    CFRelease(up);
    return YES;
}

static NSDictionary *anchor_for_element(AXUIElementRef element, NSRange range, BOOL usesTextMarkers) {
    if (!usesTextMarkers && range.length > 0) {
        CFRange cfRange = CFRangeMake((CFIndex)range.location, (CFIndex)range.length);
        AXValueRef param = AXValueCreate(kAXValueCFRangeType, &cfRange);
        if (param) {
            id boundsObj = copy_ax_param(element, kAXBoundsForRangeParameterizedAttribute, param);
            CFRelease(param);
            if (boundsObj && CFGetTypeID((__bridge CFTypeRef)boundsObj) == AXValueGetTypeID() &&
                AXValueGetType((__bridge AXValueRef)boundsObj) == kAXValueCGRectType) {
                CGRect rect = CGRectZero;
                if (AXValueGetValue((__bridge AXValueRef)boundsObj, kAXValueCGRectType, &rect) &&
                    rect.size.width > 0 && rect.size.height > 0) {
                    return @{
                        @"x": @(rect.origin.x),
                        @"y": @(rect.origin.y),
                        @"width": @(rect.size.width),
                        @"height": @(rect.size.height)
                    };
                }
            }
        }
    }
    CFTypeRef posVal = copy_ax_attr(element, kAXPositionAttribute);
    CFTypeRef sizeVal = copy_ax_attr(element, kAXSizeAttribute);
    CGPoint pos = CGPointZero;
    CGSize size = CGSizeZero;
    BOOL validPos = posVal && CFGetTypeID(posVal) == AXValueGetTypeID() &&
                    AXValueGetType((AXValueRef)posVal) == kAXValueCGPointType &&
                    AXValueGetValue((AXValueRef)posVal, kAXValueCGPointType, &pos);
    BOOL validSize = sizeVal && CFGetTypeID(sizeVal) == AXValueGetTypeID() &&
                     AXValueGetType((AXValueRef)sizeVal) == kAXValueCGSizeType &&
                     AXValueGetValue((AXValueRef)sizeVal, kAXValueCGSizeType, &size);
    if (posVal) CFRelease(posVal);
    if (sizeVal) CFRelease(sizeVal);
    if (validPos) {
        return @{
            @"x": @(pos.x),
            @"y": @(pos.y),
            @"width": @(validSize && size.width > 0 ? size.width : 1),
            @"height": @(validSize && size.height > 0 ? size.height : 1)
        };
    }
    return nil;
}

static BOOL check_session_unchanged(DictolEditableSession *session, NSString **failure) {
    NSString *focusFailure = nil;
    AXUIElementRef current = copy_focused_element_for_pid(session.pid, &focusFailure);
    if (!current) {
        if (failure) *failure = focusFailure ?: @"focus-changed";
        return NO;
    }
    BOOL sameControl = CFEqual(current, session.element);
    CFRelease(current);
    if (!sameControl) {
        if (failure) *failure = @"control-changed";
        return NO;
    }
    NSString *readFailure = nil;
    DictolEditableSnapshot *snap = read_snapshot(session.element, @(session.snapshot.usesTextMarkers), &readFailure);
    if (!snap) {
        if (failure) *failure = readFailure ?: @"unreadable";
        return NO;
    }
    if (![snap.value isEqualToString:session.snapshot.value]) {
        if (failure) *failure = @"content-changed";
        return NO;
    }
    if (!NSEqualRanges(snap.range, session.snapshot.range)) {
        if (failure) *failure = @"selection-changed";
        return NO;
    }
    return YES;
}

static BOOL verify_write_output(DictolEditableSession *session, NSString *translated) {
    if (session.snapshot.usesTextMarkers) {
        id fieldRangeObj = copy_ax_param(session.element, kAXTextMarkerRangeForUIElementParameterizedAttribute, session.element);
        NSString *doc = nil;
        if (fieldRangeObj && CFGetTypeID((__bridge CFTypeRef)fieldRangeObj) == AXTextMarkerRangeGetTypeID()) {
            doc = ax_text_for_marker_range(session.element, (__bridge AXTextMarkerRangeRef)fieldRangeObj);
        }
        return dictol_verify_replacement_write(translated, session.snapshot.value, session.snapshot.range,
                                               session.selectedWholeField, nil, doc, nil, nil, -1, -1);
    }
    NSString *currentValue = copy_ax_string(session.element, kAXValueAttribute);
    NSString *currentDoc = nil;
    NSNumber *countNum = copy_ax_number(session.element, kAXNumberOfCharactersAttribute);
    NSInteger currentCharCount = countNum ? countNum.integerValue : -1;
    if (countNum && countNum.integerValue > 0 && (NSUInteger)countNum.integerValue <= DICTOL_REPLACEMENT_MAX_TEXT_LENGTH + 1024) {
        currentDoc = ax_string_for_range(session.element, NSMakeRange(0, (NSUInteger)countNum.integerValue));
    }
    NSString *windowText = nil;
    NSString *expectedWindow = nil;
    if (!currentValue && !currentDoc && !session.selectedWholeField && session.snapshot.value &&
        session.snapshot.range.location != NSNotFound &&
        NSMaxRange(session.snapshot.range) <= session.snapshot.value.length &&
        currentCharCount >= 0) {
        NSUInteger ctxStart = session.snapshot.range.location > 64 ? session.snapshot.range.location - 64 : 0;
        NSUInteger prefixLen = session.snapshot.range.location - ctxStart;
        NSUInteger origAfterStart = NSMaxRange(session.snapshot.range);
        NSUInteger suffixLen = MIN((NSUInteger)64, session.snapshot.value.length - origAfterStart);
        NSString *prefix = [session.snapshot.value substringWithRange:NSMakeRange(ctxStart, prefixLen)];
        NSString *suffix = [session.snapshot.value substringWithRange:NSMakeRange(origAfterStart, suffixLen)];
        expectedWindow = [NSString stringWithFormat:@"%@%@%@", prefix, translated, suffix];
        NSUInteger expectedWindowLen = prefixLen + translated.length + suffixLen;
        if (ctxStart + expectedWindowLen <= (NSUInteger)currentCharCount) {
            windowText = ax_string_for_range(session.element, NSMakeRange(ctxStart, expectedWindowLen));
        }
    }
    return dictol_verify_replacement_write(translated, session.snapshot.value, session.snapshot.range,
                                           session.selectedWholeField, currentValue, currentDoc,
                                           windowText, expectedWindow,
                                           session.snapshot.nativeCharacterCount, currentCharCount);
}

#ifndef DICTOL_EDITABLE_REPLACEMENT_TESTING

int dictol_mac_capture_editable_selection(uint8_t **output, size_t *output_length) {
    @autoreleasepool {
        if (!AXIsProcessTrusted()) {
            return copy_json_buffer(@{ @"failure": @"accessibility-not-authorized" }, output, output_length);
        }

        pid_t pid = frontmost_pid();
        if (pid <= 0) {
            return copy_json_buffer(@{ @"failure": @"focus-unavailable" }, output, output_length);
        }
        if (pid == getpid()) {
            return copy_json_buffer(@{ @"failure": @"own-process" }, output, output_length);
        }

        BOOL enabledManual = NO;
        BOOL enabledEnhanced = NO;
        NSString *focusFailure = nil;
        AXUIElementRef element = copy_focused_element_for_pid(pid, &focusFailure);
        BOOL needsManualAxForContainer = NO;
        if (element) {
            NSString *initialRole = copy_ax_string(element, kAXRoleAttribute) ?: @"";
            NSString *initialSubrole = copy_ax_string(element, kAXSubroleAttribute) ?: @"";
            NSNumber *initialProtected = copy_ax_number(element, CFSTR("AXProtectedContent"));
            if (!is_allowed_editable_role(initialRole) &&
                ![initialSubrole isEqualToString:@"AXSecureTextField"] &&
                !initialProtected.boolValue) {
                needsManualAxForContainer = YES;
            }
        }
        if ((!element && [focusFailure isEqualToString:@"focus-unavailable"]) || needsManualAxForContainer) {
            enabledManual = try_enable_ax_mode(pid, CFSTR("AXManualAccessibility"));
            if (!enabledManual && !element) {
                enabledEnhanced = try_enable_ax_mode(pid, CFSTR("AXEnhancedUserInterface"));
            }
            if (enabledManual || enabledEnhanced) {
                for (int i = 0; i < 15; i++) {
                    usleep(60000);
                    NSString *pollFailure = nil;
                    AXUIElementRef candidate = copy_focused_element_for_pid(pid, &pollFailure);
                    if ([pollFailure isEqualToString:@"focus-changed"]) {
                        if (candidate) CFRelease(candidate);
                        if (element) {
                            CFRelease(element);
                            element = NULL;
                        }
                        focusFailure = pollFailure;
                        break;
                    }
                    if (candidate) {
                        NSString *candRole = copy_ax_string(candidate, kAXRoleAttribute) ?: @"";
                        if (element) CFRelease(element);
                        element = candidate;
                        if (is_allowed_editable_role(candRole)) {
                            break;
                        }
                    }
                }
            }
        }
        if (!element) {
            restore_temporary_ax_flags(pid, enabledManual, enabledEnhanced);
            return copy_json_buffer(@{ @"failure": focusFailure ?: @"focus-unavailable" }, output, output_length);
        }

        NSString *role = copy_ax_string(element, kAXRoleAttribute) ?: @"";
        NSString *subrole = copy_ax_string(element, kAXSubroleAttribute) ?: @"";
        NSNumber *protectedContent = copy_ax_number(element, CFSTR("AXProtectedContent"));
        BOOL allowedRole = is_allowed_editable_role(role);
        if ([subrole isEqualToString:@"AXSecureTextField"] || protectedContent.boolValue || !allowedRole) {
            CFRelease(element);
            restore_temporary_ax_flags(pid, enabledManual, enabledEnhanced);
            return copy_json_buffer(@{ @"failure": @"read-only" }, output, output_length);
        }

        Boolean settable = false;
        BOOL canWrite = (AXUIElementIsAttributeSettable(element, kAXSelectedTextAttribute, &settable) == kAXErrorSuccess && settable);
        if (!canWrite) {
            settable = false;
            canWrite = (AXUIElementIsAttributeSettable(element, kAXValueAttribute, &settable) == kAXErrorSuccess && settable);
        }
        if (!canWrite) {
            CFRelease(element);
            restore_temporary_ax_flags(pid, enabledManual, enabledEnhanced);
            return copy_json_buffer(@{ @"failure": @"read-only" }, output, output_length);
        }

        CFTypeRef multiRanges = copy_ax_attr(element, kAXSelectedTextRangesAttribute);
        BOOL isMultiSelection = multiRanges && CFGetTypeID(multiRanges) == CFArrayGetTypeID() &&
                                CFArrayGetCount((CFArrayRef)multiRanges) > 1;
        if (multiRanges) CFRelease(multiRanges);
        if (isMultiSelection) {
            CFRelease(element);
            restore_temporary_ax_flags(pid, enabledManual, enabledEnhanced);
            return copy_json_buffer(@{ @"failure": @"multi-selection" }, output, output_length);
        }

        NSString *readFailure = nil;
        DictolEditableSnapshot *snapshot = read_snapshot(element, nil, &readFailure);
        if (!snapshot) {
            CFRelease(element);
            restore_temporary_ax_flags(pid, enabledManual, enabledEnhanced);
            return copy_json_buffer(@{ @"failure": readFailure ?: @"unreadable" }, output, output_length);
        }

        BOOL selectedWholeField = NO;
        if (snapshot.range.length == 0) {
            // Confirm whole field is non-empty and within length limit BEFORE selecting all.
            NSString *wholeText = snapshot.value ?: @"";
            if (trim_whitespace(wholeText).length == 0) {
                CFRelease(element);
                restore_temporary_ax_flags(pid, enabledManual, enabledEnhanced);
                return copy_json_buffer(@{ @"failure": @"empty" }, output, output_length);
            }
            if (wholeText.length > DICTOL_REPLACEMENT_MAX_TEXT_LENGTH) {
                CFRelease(element);
                restore_temporary_ax_flags(pid, enabledManual, enabledEnhanced);
                return copy_json_buffer(@{ @"failure": @"too-long" }, output, output_length);
            }
            if (!post_command_key(pid, DICTOL_KEY_ANSI_A)) {
                CFRelease(element);
                restore_temporary_ax_flags(pid, enabledManual, enabledEnhanced);
                return copy_json_buffer(@{ @"failure": @"selection-unavailable" }, output, output_length);
            }

            DictolEditableSnapshot *selectedSnap = nil;
            NSString *selectFailure = @"selection-unavailable";
            for (int attempt = 0; attempt < 30; attempt++) {
                usleep(20000);
                NSString *checkFail = nil;
                AXUIElementRef current = copy_focused_element_for_pid(pid, &checkFail);
                if (!current) {
                    selectFailure = checkFail ?: @"focus-changed";
                    break;
                }
                BOOL same = CFEqual(current, element);
                CFRelease(current);
                if (!same) {
                    selectFailure = @"control-changed";
                    break;
                }
                NSString *pollFail = nil;
                DictolEditableSnapshot *cur = read_snapshot(element, @(snapshot.usesTextMarkers), &pollFail);
                if (!cur) {
                    selectFailure = pollFail ?: @"unreadable";
                    break;
                }
                if (![cur.value isEqualToString:snapshot.value]) {
                    selectFailure = @"content-changed";
                    break;
                }
                if (cur.range.length > 0) {
                    if (snapshot.usesTextMarkers &&
                        (cur.range.location != 0 || cur.range.length != cur.value.length)) {
                        selectFailure = @"selection-unavailable";
                        break;
                    }
                    selectedSnap = cur;
                    break;
                }
                if (!NSEqualRanges(cur.range, snapshot.range)) {
                    selectFailure = @"selection-changed";
                    break;
                }
            }
            if (!selectedSnap) {
                CFRelease(element);
                restore_temporary_ax_flags(pid, enabledManual, enabledEnhanced);
                return copy_json_buffer(@{ @"failure": selectFailure }, output, output_length);
            }
            snapshot = selectedSnap;
            selectedWholeField = YES;
        }

        NSString *text = [snapshot effectiveText];
        if (trim_whitespace(text).length == 0) {
            CFRelease(element);
            restore_temporary_ax_flags(pid, enabledManual, enabledEnhanced);
            return copy_json_buffer(@{ @"failure": @"empty" }, output, output_length);
        }
        if (text.length > DICTOL_REPLACEMENT_MAX_TEXT_LENGTH) {
            CFRelease(element);
            restore_temporary_ax_flags(pid, enabledManual, enabledEnhanced);
            return copy_json_buffer(@{ @"failure": @"too-long" }, output, output_length);
        }

        NSDictionary *anchor = anchor_for_element(element, snapshot.range, snapshot.usesTextMarkers);
        NSString *programName = [NSRunningApplication runningApplicationWithProcessIdentifier:pid].bundleIdentifier;
        NSString *sessionId = [NSUUID UUID].UUIDString;

        DictolEditableSession *session = [DictolEditableSession new];
        session.sessionId = sessionId;
        session.pid = pid;
        session.element = element; // takes ownership
        session.snapshot = snapshot;
        session.selectedWholeField = selectedWholeField;
        session.enabledManualAccessibility = enabledManual;
        session.enabledEnhancedUI = enabledEnhanced;

        DictolEditableSession *previous = nil;
        pthread_mutex_lock(&g_editable_session_lock);
        previous = g_active_session;
        g_active_session = session;
        pthread_mutex_unlock(&g_editable_session_lock);
        cleanup_session(previous);

        NSMutableDictionary *result = [NSMutableDictionary dictionaryWithDictionary:@{
            @"sessionId": sessionId,
            @"text": text,
            @"selectedWholeField": @(selectedWholeField)
        }];
        if (anchor) result[@"anchor"] = anchor;
        if (programName.length > 0) result[@"programName"] = programName;

        return copy_json_buffer(@{ @"result": result }, output, output_length);
    }
}

int dictol_mac_replace_editable_selection(const char *session_id,
                                          const char *translated_text,
                                          uint8_t **output,
                                          size_t *output_length) {
    @autoreleasepool {
        if (!session_id || !translated_text) {
            return copy_json_buffer(@{ @"status": @"rejected", @"failure": @"session-invalid" }, output, output_length);
        }
        NSString *requestedId = [NSString stringWithUTF8String:session_id];
        NSString *translated = [NSString stringWithUTF8String:translated_text];
        if (!requestedId.length || trim_whitespace(translated).length == 0) {
            return copy_json_buffer(@{ @"status": @"rejected", @"failure": @"empty" }, output, output_length);
        }

        DictolEditableSession *session = nil;
        pthread_mutex_lock(&g_editable_session_lock);
        if (g_active_session && [g_active_session.sessionId isEqualToString:requestedId]) {
            session = g_active_session;
            g_active_session = nil;
        }
        pthread_mutex_unlock(&g_editable_session_lock);

        if (!session) {
            return copy_json_buffer(@{ @"status": @"rejected", @"failure": @"session-invalid" }, output, output_length);
        }

        // Pre-check before touching clipboard.
        NSString *preFailure = nil;
        if (!check_session_unchanged(session, &preFailure)) {
            cleanup_session(session);
            return copy_json_buffer(@{ @"status": @"rejected", @"failure": preFailure ?: @"content-changed" }, output, output_length);
        }

        __block DictolPasteboardSnapshot *previousPasteboard = nil;
        __block NSInteger leaseChangeCount = 0;
        __block BOOL backupFailed = NO;
        __block BOOL wrotePasteboard = NO;
        run_on_main(^{
            NSPasteboard *pasteboard = [NSPasteboard generalPasteboard];
            previousPasteboard = [DictolPasteboardSnapshot captureFromPasteboard:pasteboard];
            if (!previousPasteboard) {
                backupFailed = YES;
                return;
            }
            [pasteboard clearContents];
            NSInteger clearedCount = pasteboard.changeCount;
            if ([pasteboard setString:translated forType:NSPasteboardTypeString]) {
                leaseChangeCount = pasteboard.changeCount;
                wrotePasteboard = YES;
            } else {
                [previousPasteboard restoreToPasteboard:pasteboard ifUnchangedSince:clearedCount];
            }
        });

        if (backupFailed) {
            cleanup_session(session);
            return copy_json_buffer(@{ @"status": @"rejected", @"failure": @"clipboard-backup-failed" }, output, output_length);
        }
        if (!wrotePasteboard) {
            cleanup_session(session);
            return copy_json_buffer(@{ @"status": @"rejected", @"failure": @"write-failed" }, output, output_length);
        }

        // Verify target focus/control/content FIRST, then check clipboard lease immediately before Cmd+V.
        NSString *finalFailure = nil;
        if (!check_session_unchanged(session, &finalFailure)) {
            run_on_main(^{
                [previousPasteboard restoreToPasteboard:[NSPasteboard generalPasteboard]
                                       ifUnchangedSince:leaseChangeCount];
            });
            cleanup_session(session);
            return copy_json_buffer(@{ @"status": @"rejected", @"failure": finalFailure ?: @"content-changed" }, output, output_length);
        }

        __block BOOL clipboardLeaseIntact = YES;
        run_on_main(^{
            clipboardLeaseIntact = ([NSPasteboard generalPasteboard].changeCount == leaseChangeCount);
        });
        if (!clipboardLeaseIntact) {
            // User copied something new while we verified target; abort paste and keep user's new clipboard.
            cleanup_session(session);
            return copy_json_buffer(@{ @"status": @"rejected", @"failure": @"clipboard-changed" }, output, output_length);
        }

        if (!post_command_key(session.pid, DICTOL_KEY_ANSI_V)) {
            run_on_main(^{
                [previousPasteboard restoreToPasteboard:[NSPasteboard generalPasteboard]
                                       ifUnchangedSince:leaseChangeCount];
            });
            cleanup_session(session);
            return copy_json_buffer(@{ @"status": @"rejected", @"failure": @"write-failed" }, output, output_length);
        }

        BOOL confirmed = NO;
        for (int i = 0; i < 20; i++) {
            usleep(50000);
            if (verify_write_output(session, translated)) {
                confirmed = YES;
                break;
            }
        }

        run_on_main(^{
            [previousPasteboard restoreToPasteboard:[NSPasteboard generalPasteboard]
                                   ifUnchangedSince:leaseChangeCount];
        });
        cleanup_session(session);

        if (confirmed) {
            return copy_json_buffer(@{ @"status": @"confirmed" }, output, output_length);
        }
        return copy_json_buffer(@{ @"status": @"unconfirmed", @"failure": @"write-failed" }, output, output_length);
    }
}

int dictol_mac_release_editable_selection(const char *session_id) {
    @autoreleasepool {
        if (!session_id) return 1;
        NSString *requestedId = [NSString stringWithUTF8String:session_id];
        DictolEditableSession *session = nil;
        pthread_mutex_lock(&g_editable_session_lock);
        if (g_active_session && [g_active_session.sessionId isEqualToString:requestedId]) {
            session = g_active_session;
            g_active_session = nil;
        }
        pthread_mutex_unlock(&g_editable_session_lock);
        cleanup_session(session);
        return 1;
    }
}

#endif
