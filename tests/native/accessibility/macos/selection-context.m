#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>
#include <string.h>

static NSString *sample;
static CFRange selected;
static BOOL secure;
static BOOL multiple;
static BOOL range_supported = YES;
static BOOL marker_selection;
static BOOL backwards;
static CFRange paragraph;

static AXTextMarkerRef text_marker(CFIndex offset) {
    return AXTextMarkerCreate(NULL, (const UInt8 *)&offset, sizeof(offset));
}

static CFIndex marker_offset(AXTextMarkerRef marker) {
    CFIndex offset;
    memcpy(&offset, AXTextMarkerGetBytePtr(marker), sizeof(offset));
    return offset;
}

static AXTextMarkerRangeRef marker_range(CFIndex start, CFIndex end) {
    AXTextMarkerRef first = text_marker(start);
    AXTextMarkerRef last = text_marker(end);
    AXTextMarkerRangeRef range = AXTextMarkerRangeCreate(NULL, first, last);
    CFRelease(first);
    CFRelease(last);
    return range;
}

static AXError selection_attribute(AXUIElementRef element, CFStringRef attribute, CFTypeRef *value) {
    *value = NULL;
    if (CFEqual(attribute, kAXSubroleAttribute) && secure) {
        *value = CFRetain(CFSTR("AXSecureTextField"));
    } else if (CFEqual(attribute, kAXSelectedTextRangeAttribute) && !marker_selection) {
        *value = AXValueCreate(kAXValueCFRangeType, &selected);
    } else if (CFEqual(attribute, kAXSelectedTextMarkerRangeAttribute) && marker_selection) {
        CFIndex start = selected.location;
        CFIndex end = start + selected.length;
        *value = backwards ? marker_range(end, start) : marker_range(start, end);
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
    if (marker_selection) {
        if (CFEqual(attribute, kAXPreviousParagraphStartTextMarkerForTextMarkerParameterizedAttribute)) {
            *value = text_marker(paragraph.location);
        } else if (CFEqual(attribute, kAXNextParagraphEndTextMarkerForTextMarkerParameterizedAttribute)) {
            *value = text_marker(paragraph.location + paragraph.length);
        } else if (CFEqual(attribute, kAXTextMarkerRangeForUnorderedTextMarkersParameterizedAttribute)) {
            CFArrayRef markers = (CFArrayRef)parameter;
            CFIndex first = marker_offset((AXTextMarkerRef)CFArrayGetValueAtIndex(markers, 0));
            CFIndex last = marker_offset((AXTextMarkerRef)CFArrayGetValueAtIndex(markers, 1));
            *value = marker_range(MIN(first, last), MAX(first, last));
        } else if (CFEqual(attribute, kAXLengthForTextMarkerRangeParameterizedAttribute) ||
                   CFEqual(attribute, kAXStringForTextMarkerRangeParameterizedAttribute)) {
            AXTextMarkerRef first = AXTextMarkerRangeCopyStartMarker((AXTextMarkerRangeRef)parameter);
            AXTextMarkerRef last = AXTextMarkerRangeCopyEndMarker((AXTextMarkerRangeRef)parameter);
            CFIndex start = marker_offset(first);
            CFIndex length = marker_offset(last) - start;
            CFRelease(first);
            CFRelease(last);
            NSCAssert(length >= 0, @"context uses document order");
            if (CFEqual(attribute, kAXLengthForTextMarkerRangeParameterizedAttribute)) {
                *value = CFNumberCreate(NULL, kCFNumberCFIndexType, &length);
            } else {
                NSCAssert(length <= 4096, @"do not fetch oversize marker text");
                *value = CFBridgingRetain([sample substringWithRange:NSMakeRange(start, length)]);
            }
        }
        return *value ? kAXErrorSuccess : kAXErrorParameterizedAttributeUnsupported;
    }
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
    BOOL blocked = NO;
    NSDictionary *result = selection_context(element, &blocked);
    NSCAssert([result[@"text"] isEqualToString:sample] &&
              [result[@"start"] unsignedIntegerValue] == second.location &&
              [result[@"end"] unsignedIntegerValue] == NSMaxRange(second), @"UTF-16 selection range");
    range_supported = NO;
    NSCAssert([selection_context(element, &blocked)[@"text"] isEqualToString:sample], @"AXValue fallback");
    range_supported = YES;
    sample = [@"prefix " stringByPaddingToLength:10000 withString:@"a" startingAtIndex:0];
    selected = CFRangeMake(5000, 5);
    result = selection_context(element, &blocked);
    NSCAssert([result[@"text"] length] == 8197 && [result[@"start"] intValue] == 4096,
              @"bounded context around selection");
    selected = CFRangeMake(0, 0);
    NSCAssert(selection_context(element, &blocked) == nil, @"empty selection");
    selected = CFRangeMake(10000, 5);
    NSCAssert(selection_context(element, &blocked) == nil, @"out of bounds");
    selected = CFRangeMake(0, 5);
    secure = YES;
    NSCAssert(selection_context(element, &blocked) == nil && blocked, @"secure field");
    secure = NO;
    multiple = YES;
    NSCAssert(selection_context(element, &blocked) == nil && blocked, @"discontinuous selection");
    multiple = NO;
    sample = @"world";
    selected = CFRangeMake(0, sample.length);
    NSCAssert(selection_context(element, &blocked) == nil && !blocked, @"selection without context");

    sample = @"Outside. 😀 world is here.\nAnother world is there.";
    second = [sample rangeOfString:@"world" options:NSBackwardsSearch];
    selected = CFRangeMake(second.location, second.length);
    paragraph = CFRangeMake(9, sample.length - 9);
    marker_selection = YES;
    for (int direction = 0; direction < 2; direction++) {
        backwards = direction == 1;
        result = selection_context(element, &blocked);
        NSCAssert([result[@"text"] isEqualToString:[sample substringFromIndex:paragraph.location]] &&
                  [result[@"start"] unsignedIntegerValue] == second.location - paragraph.location &&
                  [result[@"end"] unsignedIntegerValue] == NSMaxRange(second) - paragraph.location,
                  @"marker ranges with repeated words and UTF-16 offsets in either drag direction");
    }
    NSRange across_lines = [sample rangeOfString:@"here.\nAnother"];
    selected = CFRangeMake(across_lines.location, across_lines.length);
    result = selection_context(element, &blocked);
    NSUInteger offset = [result[@"start"] unsignedIntegerValue];
    NSCAssert(result && [[result[@"text"] substringWithRange:NSMakeRange(offset, across_lines.length)]
                         isEqualToString:@"here.\nAnother"], @"marker selection spanning lines");

    sample = [@"prefix " stringByPaddingToLength:5000 withString:@"a" startingAtIndex:0];
    sample = [sample stringByAppendingString:@"world in context."];
    paragraph = CFRangeMake(0, sample.length);
    selected = CFRangeMake(5000, 5);
    result = selection_context(element, &blocked);
    NSCAssert([result[@"text"] isEqualToString:@"world in context."] &&
              [result[@"start"] unsignedIntegerValue] == 0, @"use the side within the read limit");
    selected = CFRangeMake(5000, 0);
    NSCAssert(selection_context(element, &blocked) == nil, @"caret without selection");
    CFRelease(element);
    NSLog(@"AX selection context scenarios passed");
} return 0; }
