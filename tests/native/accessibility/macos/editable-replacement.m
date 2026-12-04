#define DICTOL_EDITABLE_REPLACEMENT_TESTING 1
#import "../../../../native/accessibility/macos/src/editable_replacement.m"
#include <assert.h>
#include <stdio.h>

static void test_content_resolution(void) {
    NSString *failure = nil;

    // Empty character count -> empty
    assert(dictol_resolve_editable_content(@"Placeholder", @(0), @"Placeholder", nil, &failure) == nil);
    assert([failure isEqualToString:@"empty"]);

    // Placeholder matching value without character count -> empty
    failure = nil;
    assert(dictol_resolve_editable_content(@"Type here...", nil, @"Type here...", nil, &failure) == nil);
    assert([failure isEqualToString:@"empty"]);

    // Real document text overrides placeholder value
    failure = nil;
    NSString *resolved = dictol_resolve_editable_content(@"Type here...", @(5), @"Type here...", @"Hello", &failure);
    assert([resolved isEqualToString:@"Hello"]);
    assert(failure == nil);

    // Whitespace-only content -> empty
    failure = nil;
    assert(dictol_resolve_editable_content(@"   \n\t ", @(6), nil, @"   \n\t ", &failure) == nil);
    assert([failure isEqualToString:@"empty"]);

    // Positive count with empty string -> unreadable
    failure = nil;
    assert(dictol_resolve_editable_content(@"", @(4), nil, nil, &failure) == nil);
    assert([failure isEqualToString:@"unreadable"]);

    // Negative count -> unreadable
    failure = nil;
    assert(dictol_resolve_editable_content(@"Hello", @(-1), nil, nil, &failure) == nil);
    assert([failure isEqualToString:@"unreadable"]);
}

static void test_write_verification(void) {
    // 1. Direct range verification matches with CRLF and Unicode normalization
    assert(dictol_verify_replacement_write(@"caf\u00e9\nworld", @"Hello world", NSMakeRange(0, 5),
                                           NO, @"cafe\u0301\r\nworld", nil, nil));

    // 2. Whole-field verification matches currentValue or currentDocument
    assert(dictol_verify_replacement_write(@"你好世界", @"Hello world", NSMakeRange(0, 11),
                                           YES, nil, @"  你好世界\n", nil));
    assert(dictol_verify_replacement_write(@"你好世界", @"Hello world", NSMakeRange(0, 11),
                                           YES, nil, @"stale", @"你好世界"));
    assert(!dictol_verify_replacement_write(@"你好世界", @"Hello world", NSMakeRange(0, 11),
                                            YES, nil, @"Hello world", @"Hello world"));

    // 3. Partial replacement fallback verifies concatenated document
    assert(dictol_verify_replacement_write(@"世界", @"Hello world!", NSMakeRange(6, 5),
                                           NO, nil, @"Hello 世界!", nil));
    assert(!dictol_verify_replacement_write(@"世界", @"Hello world!", NSMakeRange(6, 5),
                                            NO, nil, @"Hello world!", nil));

    // 4. Empty translated text never verifies
    assert(!dictol_verify_replacement_write(@"   ", @"Hello", NSMakeRange(0, 5),
                                            YES, @"   ", @"   ", nil));
}

static void test_snapshot_matching(void) {
    DictolEditableSnapshot *a = [DictolEditableSnapshot new];
    a.value = @"Hello 世界";
    a.range = NSMakeRange(6, 2);
    a.selectedText = @"世界";
    a.usesTextMarkers = NO;

    DictolEditableSnapshot *b = [DictolEditableSnapshot new];
    b.value = @"Hello 世界";
    b.range = NSMakeRange(6, 2);
    b.selectedText = @"世界";
    b.usesTextMarkers = NO;

    assert([a matchesSnapshot:b]);
    assert([[a effectiveText] isEqualToString:@"世界"]);

    b.range = NSMakeRange(0, 5);
    assert(![a matchesSnapshot:b]);

    b.range = NSMakeRange(6, 2);
    b.value = @"Hello 世界!";
    assert(![a matchesSnapshot:b]);
}

int main(void) {
    @autoreleasepool {
        test_content_resolution();
        test_write_verification();
        test_snapshot_matching();
        printf("macOS editable-replacement native tests passed\n");
    }
    return 0;
}
