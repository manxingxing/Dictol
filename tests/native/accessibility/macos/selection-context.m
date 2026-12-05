#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>
#include <string.h>

static NSString *sample;
static CFRange selected;
static BOOL secure;
static BOOL multiple;
static BOOL range_supported = YES;
static BOOL marker_selection;
static BOOL document_range_supported;
static BOOL paragraph_supported = YES;
static BOOL backwards;
static CFRange paragraph;
static CFStringRef element_role = kAXTextAreaRole;
static CFStringRef block_role;
static AXUIElementRef block_node;
static AXUIElementRef sibling_node;
static AXUIElementRef selected_node;
static CFRange node_range;
static BOOL marker_node_supported;
static BOOL geometry_supported;
static BOOL multiline_geometry;
static BOOL position_supported;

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
    if (block_node && (element == selected_node || element == sibling_node || element == block_node)) {
        BOOL selected_first = node_range.location == paragraph.location;
        if (CFEqual(attribute, kAXRoleAttribute)) {
            *value = CFRetain(element == block_node ? block_role : kAXStaticTextRole);
        } else if (element == selected_node && !marker_selection && CFEqual(attribute, kAXSelectedTextRangeAttribute)) {
            CFRange local = CFRangeMake(selected.location - node_range.location, selected.length);
            *value = AXValueCreate(kAXValueCFRangeType, &local);
        } else if (element == selected_node && CFEqual(attribute, kAXParentAttribute)) {
            *value = CFRetain(block_node);
        } else if (element == block_node && CFEqual(attribute, kAXChildrenAttribute)) {
            const void *children[] = {selected_first ? selected_node : sibling_node,
                                      selected_first ? sibling_node : selected_node};
            *value = CFArrayCreate(NULL, children, 2, &kCFTypeArrayCallBacks);
        } else if (CFEqual(attribute, kAXValueAttribute) && element != block_node) {
            CFRange text_range = node_range;
            if (element == sibling_node) {
                CFIndex end = node_range.location + node_range.length;
                text_range = selected_first ? CFRangeMake(end, paragraph.location + paragraph.length - end)
                                            : CFRangeMake(paragraph.location, node_range.location - paragraph.location);
            }
            NSString *text = [sample substringWithRange:NSMakeRange(text_range.location, text_range.length)];
            *value = CFBridgingRetain(text);
        }
        return *value ? kAXErrorSuccess : kAXErrorAttributeUnsupported;
    }
    if (CFEqual(attribute, kAXRoleAttribute)) {
        *value = CFRetain(element_role);
    } else if (CFEqual(attribute, kAXSubroleAttribute) && secure) {
        *value = CFRetain(CFSTR("AXSecureTextField"));
    } else if (CFEqual(attribute, kAXSelectedTextRangeAttribute) && (!marker_selection || document_range_supported)) {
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
    if (position_supported && CFEqual(attribute, kAXRangeForPositionParameterizedAttribute)) {
        CGPoint point;
        AXValueGetValue((AXValueRef)parameter, kAXValueCGPointType, &point);
        CFRange range = CFRangeMake((CFIndex)(point.x / 10), 1);
        *value = AXValueCreate(kAXValueCFRangeType, &range);
        return kAXErrorSuccess;
    }
    if (geometry_supported && CFEqual(attribute, kAXBoundsForRangeParameterizedAttribute)) {
        CFRange range;
        AXValueGetValue((AXValueRef)parameter, kAXValueCFRangeType, &range);
        CGRect bounds = CGRectMake(range.location * 10, 0, range.length * 10, 20);
        if (multiline_geometry) {
            NSUInteger newline = [sample rangeOfString:@"\n"].location;
            if (range.location > newline) {
                bounds.origin = CGPointMake((range.location - newline - 1) * 10, 40);
            } else if (range.location + range.length > newline + 1) {
                bounds = CGRectMake(0, 0, sample.length * 10, 60);
            }
        }
        *value = AXValueCreate(kAXValueCGRectType, &bounds);
        return kAXErrorSuccess;
    }
    if (marker_selection) {
        if (CFEqual(attribute, kAXPreviousTextMarkerForTextMarkerParameterizedAttribute)) {
            CFIndex offset = marker_offset((AXTextMarkerRef)parameter);
            if (offset > 0) *value = text_marker(offset - 1);
        } else if (paragraph_supported &&
                   CFEqual(attribute, kAXParagraphTextMarkerRangeForTextMarkerParameterizedAttribute)) {
            CFIndex offset = marker_offset((AXTextMarkerRef)parameter);
            CFIndex end = paragraph.location + paragraph.length;
            *value = offset < end ? marker_range(paragraph.location, end) : marker_range(end, sample.length);
        } else if (CFEqual(attribute, kAXUIElementForTextMarkerParameterizedAttribute) && marker_node_supported) {
            CFIndex offset = marker_offset((AXTextMarkerRef)parameter);
            if (offset >= node_range.location && offset < node_range.location + node_range.length) {
                *value = CFRetain(selected_node);
            }
        } else if (CFEqual(attribute, kAXTextMarkerRangeForUIElementParameterizedAttribute) &&
                   parameter == selected_node) {
            *value = marker_range(node_range.location, node_range.location + node_range.length);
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
    CFIndex start = element == selected_node ? node_range.location + range.location : range.location;
    *value = CFBridgingRetain([sample substringWithRange:NSMakeRange(start, range.length)]);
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
    element_role = CFSTR("AXWebArea");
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

    block_node = AXUIElementCreateApplication(2001);
    sibling_node = AXUIElementCreateApplication(2002);
    selected_node = AXUIElementCreateApplication(2003);
    block_role = CFSTR("AXHeading");
    NSString *heading = @"😀 A shared\ntext boundary";
    NSString *heading_context = @"😀 A shared text boundary";
    sample = [heading stringByAppendingString:@"More body text."];
    NSRange word = [heading rangeOfString:@"boundary"];
    paragraph = CFRangeMake(0, heading.length);
    selected = CFRangeMake(word.location, word.length);
    node_range = paragraph;
    marker_node_supported = YES;
    DictolTextMatch *hover = matched_word(selected_node, heading, word.location, word, CGRectZero);
    hover.role = @"AXStaticText";
    NSDictionary *hover_result = finish_text_match(hover, YES);
    result = selection_context(element, &blocked);
    NSCAssert([result[@"text"] isEqualToString:heading_context] &&
              [result[@"text"] isEqualToString:hover_result[@"text"]] &&
              [result[@"start"] isEqual:hover_result[@"offset"]] &&
              [result[@"end"] unsignedIntegerValue] == heading.length,
              @"selection and hover stay in the same heading text node");
    marker_selection = NO;
    NSCAssert([selection_context(selected_node, &blocked) isEqualToDictionary:result],
              @"a node-local numeric selection uses the same heading context");
    marker_selection = YES;
    NSRange wrapped = [heading rangeOfString:@"shared\ntext"];
    selected = CFRangeMake(wrapped.location, wrapped.length);
    result = selection_context(element, &blocked);
    NSCAssert([result[@"text"] isEqualToString:heading] &&
              [result[@"start"] unsignedIntegerValue] == wrapped.location &&
              [result[@"end"] unsignedIntegerValue] == NSMaxRange(wrapped),
              @"normalization preserves line breaks inside the actual selection");

    // The selection begins in one inline node and ends in its sibling.
    node_range = CFRangeMake(0, word.location);
    NSRange phrase = [heading rangeOfString:@"text boundary"];
    selected = CFRangeMake(phrase.location, phrase.length);
    for (NSString *role in @[@"AXHeading", (__bridge NSString *)kAXGroupRole]) {
        block_role = (__bridge CFStringRef)role;
        result = selection_context(element, &blocked);
        NSCAssert([result[@"text"] isEqualToString:heading_context] &&
                  [result[@"start"] unsignedIntegerValue] == phrase.location &&
                  [result[@"end"] unsignedIntegerValue] == NSMaxRange(phrase),
                  @"marker prefix maps the complete selection across adjacent inline nodes in %@", role);
    }

    marker_node_supported = NO;
    selected = CFRangeMake(word.location, word.length);
    result = selection_context(element, &blocked);
    NSCAssert([result[@"text"] isEqualToString:heading] &&
              [result[@"end"] unsignedIntegerValue] == heading.length,
              @"paragraph fallback stays inside a heading when the selection ends at its boundary");
    selected = paragraph;
    document_range_supported = YES;
    result = selection_context(element, &blocked);
    NSCAssert([result[@"text"] isEqualToString:heading],
              @"a complete paragraph selection does not fall back to flattened document text");
    paragraph_supported = NO;
    selected = CFRangeMake(word.location, word.length);
    result = selection_context(element, &blocked);
    NSCAssert([result[@"text"] isEqualToString:[heading substringWithRange:word]] &&
              [result[@"start"] unsignedIntegerValue] == 0,
              @"a verified selection with no paragraph bounds does not use the flattened document");
    marker_selection = NO;
    NSCAssert(selection_context(element, &blocked) == nil,
              @"a document's numeric range alone cannot identify its context boundaries");
    // Read-only providers can expose selected text without either range interface.
    AXUIElementRef saved_block = block_node;
    block_node = NULL;
    element_role = kAXStaticTextRole;
    geometry_supported = YES;
    sample = @"😀 world is here. Another world is there.";
    NSRange repeated = [sample rangeOfString:@"world" options:NSBackwardsSearch];
    CGPoint point = CGPointMake(repeated.location * 10 + 20, 10);
    result = selection_context_in_text_node(element, @"world", point);
    NSCAssert([result[@"start"] unsignedIntegerValue] == repeated.location &&
              [result[@"end"] unsignedIntegerValue] == NSMaxRange(repeated) &&
              [result[@"text"] isEqualToString:sample],
              @"range-less selection uses geometry to select the correct repeated word");
    NSCAssert(selection_context_in_text_node(element, @"other", point) == nil,
              @"selected text must match the hit node");
    NSCAssert(selection_context_in_text_node(element, @"world", CGPointMake(1000, 10)) == nil,
              @"selected text elsewhere on screen cannot provide context");
    sample = @"Before. A shared\ntext boundary. After.";
    multiline_geometry = YES;
    NSRange phrase_range = [sample rangeOfString:@"shared\ntext"];
    result = selection_context_in_text_node(element, @"shared\ntext",
        CGPointMake(phrase_range.location * 10 + 10, 10));
    NSCAssert([[result[@"text"] substringWithRange:NSMakeRange(
        [result[@"start"] unsignedIntegerValue], [result[@"end"] unsignedIntegerValue] -
        [result[@"start"] unsignedIntegerValue])] isEqualToString:@"shared\ntext"],
        @"range-less phrases preserve the selected line break and UTF-16 offsets");
    NSCAssert(selection_context_in_text_node(element, @"shared\ntext",
        CGPointMake(phrase_range.location * 10 + 10, 30)) == nil,
        @"the empty area between selected lines does not identify the selection");
    multiline_geometry = NO;
    block_node = saved_block;
    block_role = kAXGroupRole;
    sample = @"Before. firstsecond after.";
    paragraph = CFRangeMake(0, sample.length);
    node_range = CFRangeMake(0, 13);
    result = selection_context_in_text_node(selected_node, @"firstsecond", CGPointMake(100, 10));
    NSCAssert([result[@"text"] isEqualToString:sample] &&
              [result[@"start"] unsignedIntegerValue] == 8 &&
              [result[@"end"] unsignedIntegerValue] == 19,
              @"range-less selection spans adjacent inline nodes using the hit node's geometry");
    NSString *prefix = [@"the " stringByPaddingToLength:160 withString:@"the " startingAtIndex:0];
    sample = [prefix stringByAppendingString:@"the selected word."];
    paragraph = CFRangeMake(0, sample.length);
    node_range = CFRangeMake(prefix.length, sample.length - prefix.length);
    result = selection_context_in_text_node(selected_node, @"the", CGPointMake(10, 10));
    NSCAssert([result[@"start"] unsignedIntegerValue] == prefix.length,
              @"repeated words in sibling nodes do not consume the hit node's geometry budget");
    block_node = NULL;
    sample = @"aa";
    NSCAssert(selection_context_in_text_node(element, @"a", CGPointMake(10, 10)) == nil,
              @"ambiguous geometry must not choose an arbitrary repeated occurrence");
    sample = [[@"prefix " stringByPaddingToLength:10000 withString:@"text " startingAtIndex:0]
        stringByAppendingString:@"world is here. Next sentence."];
    position_supported = YES;
    result = selection_context_in_text_node(element, @"world", CGPointMake(100020, 10));
    NSCAssert(result && [result[@"text"] length] <= 8192 &&
              [[result[@"text"] substringWithRange:NSMakeRange(
                  [result[@"start"] unsignedIntegerValue], 5)] isEqualToString:@"world"],
              @"a long text node uses point positioning and a bounded context window");
    NSRange common = [sample rangeOfString:@"text" options:0 range:NSMakeRange(9000, 1000)];
    result = selection_context_in_text_node(element, @"text", CGPointMake(common.location * 10 + 10, 10));
    NSCAssert(result && [result[@"start"] unsignedIntegerValue] == 4095 &&
              [[result[@"text"] substringWithRange:NSMakeRange(
                  [result[@"start"] unsignedIntegerValue], 4)] isEqualToString:@"text"],
              @"point positioning disambiguates a common word in a long repeated text node");
    position_supported = NO;
    sample = @"shared\ntext";
    secure = YES;
    NSCAssert(selection_context_in_text_node(element, @"shared\ntext", point) == nil,
              @"range-less secure fields are rejected");
    secure = NO;
    geometry_supported = NO;
    NSCAssert(selection_context_in_text_node(element, @"shared\ntext", point) == nil,
              @"text without range geometry is insufficient");
    block_node = saved_block;
    CFRelease(selected_node);
    CFRelease(sibling_node);
    CFRelease(block_node);
    CFRelease(element);
    NSLog(@"AX selection context scenarios passed");
} return 0; }
