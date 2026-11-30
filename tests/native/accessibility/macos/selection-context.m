#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>

static NSString *sample;
static CFRange selected;
static BOOL secure;
static BOOL multiple;
static BOOL range_supported = YES;

static AXError selection_attribute(AXUIElementRef element, CFStringRef attribute, CFTypeRef *value) {
    *value = NULL;
    if (CFEqual(attribute, kAXSubroleAttribute) && secure) {
        *value = CFRetain(CFSTR("AXSecureTextField"));
    } else if (CFEqual(attribute, kAXSelectedTextRangeAttribute)) {
        *value = AXValueCreate(kAXValueCFRangeType, &selected);
    } else if (CFEqual(attribute, kAXSelectedTextRangesAttribute) && multiple) {
        const void *ranges[] = {kCFNull, kCFNull};
        *value = CFArrayCreate(NULL, ranges, 2, &kCFTypeArrayCallBacks);
    } else if (CFEqual(attribute, kAXNumberOfCharactersAttribute)) {
        CFIndex length = sample.length;
        *value = CFNumberCreate(NULL, kCFNumberCFIndexType, &length);
    } else if (CFEqual(attribute, kAXValueAttribute)) {
        *value = CFBridgingRetain(sample);
    }
    return *value ? kAXErrorSuccess : kAXErrorAttributeUnsupported;
}

static AXError selection_parameter(AXUIElementRef element, CFStringRef attribute,
                                    CFTypeRef parameter, CFTypeRef *value) {
    *value = NULL;
    if (!range_supported || !CFEqual(attribute, kAXStringForRangeParameterizedAttribute)) {
        return kAXErrorParameterizedAttributeUnsupported;
    }
    CFRange range;
    AXValueGetValue((AXValueRef)parameter, kAXValueCFRangeType, &range);
    *value = CFBridgingRetain([sample substringWithRange:NSMakeRange(range.location, range.length)]);
    return kAXErrorSuccess;
}

#define AXUIElementCopyAttributeValue selection_attribute
#define AXUIElementCopyParameterizedAttributeValue selection_parameter
#include "../../../../native/accessibility/macos/src/accessibility.m"

int main(void) { @autoreleasepool {
    AXUIElementRef element = AXUIElementCreateApplication(2000);
    sample = @"😀 world is here. Another world is there.";
    NSRange second = [sample rangeOfString:@"world" options:NSBackwardsSearch];
    selected = CFRangeMake(second.location, second.length);
    NSDictionary *result = selection_context(element);
    NSCAssert([result[@"text"] isEqualToString:sample] &&
              [result[@"start"] unsignedIntegerValue] == second.location &&
              [result[@"end"] unsignedIntegerValue] == NSMaxRange(second), @"UTF-16 selection range");
    range_supported = NO;
    NSCAssert([selection_context(element)[@"text"] isEqualToString:sample], @"AXValue fallback");
    range_supported = YES;
    sample = [@"prefix " stringByPaddingToLength:10000 withString:@"a" startingAtIndex:0];
    selected = CFRangeMake(5000, 5);
    result = selection_context(element);
    NSCAssert([result[@"text"] length] == 8197 && [result[@"start"] intValue] == 4096,
              @"bounded context around selection");
    selected = CFRangeMake(0, 0);
    NSCAssert(selection_context(element) == nil, @"empty selection");
    selected = CFRangeMake(10000, 5);
    NSCAssert(selection_context(element) == nil, @"out of bounds");
    selected = CFRangeMake(0, 5);
    secure = YES;
    NSCAssert(selection_context(element) == nil, @"secure field");
    secure = NO;
    multiple = YES;
    NSCAssert(selection_context(element) == nil, @"discontinuous selection");
    CFRelease(element);
    NSLog(@"AX selection context scenarios passed");
} return 0; }
