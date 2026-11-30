#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>

#ifdef __cplusplus
extern "C" {
#endif

// Main-thread entry points. A null image and error indicate cancellation.
// The completion borrows the cropped image and receives global top-left screen points.
void select_frozen_region(void (^completion)(CGImageRef, CGRect, NSError *));
void cancel_frozen_region(void);
CGImageRef crop_frozen_region(CGImageRef source, CGSize display_size, CGRect local_rect) CF_RETURNS_RETAINED;

#ifdef __cplusplus
}
#endif
