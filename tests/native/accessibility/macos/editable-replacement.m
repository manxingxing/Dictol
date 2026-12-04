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
    // 1. Whole-field verification matches currentValue or currentDocument with CRLF/Unicode normalization
    assert(dictol_verify_replacement_write(@"caf\u00e9\nworld", @"Hello world", NSMakeRange(0, 11),
                                           YES, @"cafe\u0301\r\nworld", nil, nil, nil, -1, -1));
    assert(dictol_verify_replacement_write(@"你好世界", @"Hello world", NSMakeRange(0, 11),
                                           YES, @"  你好世界\n", nil, nil, nil, -1, -1));
    assert(dictol_verify_replacement_write(@"你好世界", @"Hello world", NSMakeRange(0, 11),
                                           YES, @"stale", @"你好世界", nil, nil, -1, -1));
    assert(!dictol_verify_replacement_write(@"你好世界", @"Hello world", NSMakeRange(0, 11),
                                            YES, @"Hello world", @"Hello world", nil, nil, -1, -1));

    // 2. Partial replacement verifies exact concatenated document
    assert(dictol_verify_replacement_write(@"世界", @"Hello world!", NSMakeRange(6, 5),
                                           NO, @"Hello 世界!", nil, nil, nil, -1, -1));
    assert(!dictol_verify_replacement_write(@"世界", @"Hello world!", NSMakeRange(6, 5),
                                            NO, @"Hello world!", nil, nil, nil, -1, -1));

    // 3. Regression: translated prefix of original selection ("Testing" -> "Test") must NOT falsely verify
    assert(!dictol_verify_replacement_write(@"Test", @"Testing", NSMakeRange(0, 7),
                                            NO, @"Testing", @"Testing", nil, nil, 7, 7));
    assert(dictol_verify_replacement_write(@"Test", @"Testing", NSMakeRange(0, 7),
                                           NO, @"Test", nil, nil, nil, 7, 4));

    // 4. Regression: nearby text already containing translation ("Hello 你好" -> "你好") must NOT falsely verify
    assert(!dictol_verify_replacement_write(@"你好", @"Hello 你好", NSMakeRange(0, 5),
                                            NO, @"Hello 你好", nil, nil, nil, 8, 8));
    assert(dictol_verify_replacement_write(@"你好", @"Hello 你好", NSMakeRange(0, 5),
                                           NO, @"你好 你好", nil, nil, nil, 8, 5));

    // 5. Huge-document fallback requires BOTH expected character count AND surrounding window match
    assert(dictol_verify_replacement_write(@"Test", @"prefix Testing suffix", NSMakeRange(7, 7),
                                           NO, nil, nil, @"prefix Test suffix", @"prefix Test suffix",
                                           21, 18));
    assert(!dictol_verify_replacement_write(@"Test", @"prefix Testing suffix", NSMakeRange(7, 7),
                                            NO, nil, nil, @"prefix Test suffix", @"prefix Test suffix",
                                            21, 21));

    // 6. Empty translated text never verifies
    assert(!dictol_verify_replacement_write(@"   ", @"Hello", NSMakeRange(0, 5),
                                            YES, @"   ", nil, nil, nil, -1, -1));
}

static void test_pasteboard_backup_fail_closed(void) {
    // Empty pasteboard succeeds with empty items
    DictolPasteboardSnapshot *emptySnap = [DictolPasteboardSnapshot
        captureFromItems:@[]
              typesBlock:^NSArray<NSPasteboardType> *(id item) { return @[]; }
               dataBlock:^NSData *(id item, NSPasteboardType type) { return nil; }];
    assert(emptySnap != nil);
    assert(emptySnap.items.count == 0);

    // Item with 2 formats where both resolve succeeds
    NSDictionary *completeItem = @{
        NSPasteboardTypeString: [@"hello" dataUsingEncoding:NSUTF8StringEncoding],
        NSPasteboardTypeRTF: [@"{\\rtf1 hi}" dataUsingEncoding:NSUTF8StringEncoding]
    };
    DictolPasteboardSnapshot *okSnap = [DictolPasteboardSnapshot
        captureFromItems:@[completeItem]
              typesBlock:^NSArray<NSPasteboardType> *(id item) { return [item allKeys]; }
               dataBlock:^NSData *(id item, NSPasteboardType type) { return item[type]; }];
    assert(okSnap != nil);
    assert(okSnap.items.count == 1);
    assert(okSnap.items[0].count == 2);

    // Regression: item declaring 2 formats where 1 returns nil MUST fail closed (return nil)
    NSArray<NSPasteboardType> *twoTypes = @[NSPasteboardTypeString, NSPasteboardTypeHTML];
    DictolPasteboardSnapshot *incompleteSnap = [DictolPasteboardSnapshot
        captureFromItems:@[@"stub-item"]
              typesBlock:^NSArray<NSPasteboardType> *(id item) { return twoTypes; }
               dataBlock:^NSData *(id item, NSPasteboardType type) {
                   if ([type isEqualToString:NSPasteboardTypeString]) {
                       return [@"hello" dataUsingEncoding:NSUTF8StringEncoding];
                   }
                   return nil;
               }];
    assert(incompleteSnap == nil);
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
        test_pasteboard_backup_fail_closed();
        test_snapshot_matching();
        printf("macOS editable-replacement native tests passed\n");
    }
    return 0;
}
