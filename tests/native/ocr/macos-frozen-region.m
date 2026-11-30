#import "capture.h"
#import "frozen_region.h"
#include <assert.h>
#include <stdbool.h>
#include <stdlib.h>

CGImageRef capture_display(uint32_t display_id, NSError **error) {
    abort(); // Cropping the frozen frame must never invoke a capture.
}

static void release_source(void *info, const void *data, size_t size) {
    *(bool *)info = true;
    free((void *)data);
}

int main(void) {
    @autoreleasepool {
        const size_t width = 12, height = 10, stride = width * 4;
        uint8_t *pixels = calloc(height, stride);
        assert(pixels);
        for (size_t y = 0; y < height; y++) {
            for (size_t x = 0; x < width; x++) {
                uint8_t *pixel = pixels + y * stride + x * 4;
                pixel[0] = (uint8_t)(x * 16);
                pixel[1] = (uint8_t)(y * 16);
                pixel[2] = 144;
                pixel[3] = 255;
            }
        }
        bool released = false;
        CGDataProviderRef provider = CGDataProviderCreateWithData(&released, pixels, stride * height, release_source);
        CGColorSpaceRef color = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGImageRef frame = CGImageCreate(width, height, 8, 32, stride, color,
            (CGBitmapInfo)kCGImageAlphaPremultipliedLast, provider, NULL, false, kCGRenderingIntentDefault);
        CGDataProviderRelease(provider);
        CGColorSpaceRelease(color);

        CGImageRef crop = crop_frozen_region(frame, CGSizeMake(6, 5), CGRectMake(1.5, 0.5, 2, 2));
        assert(crop && CGImageGetWidth(crop) == 4 && CGImageGetHeight(crop) == 4);
        CGImageRelease(frame);
        assert(released); // The selected region owns its pixels independently of the display.

        CFDataRef data = CGDataProviderCopyData(CGImageGetDataProvider(crop));
        const uint8_t *first = CFDataGetBytePtr(data);
        const uint8_t *last = first + 3 * CGImageGetBytesPerRow(crop) + 3 * 4;
        assert(first[0] == 48 && first[1] == 16 && first[2] == 144);
        assert(last[0] == 96 && last[1] == 64 && last[2] == 144);
        CFRelease(data);
        CGImageRelease(crop);
    }
}
