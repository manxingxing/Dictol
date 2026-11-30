use super::{CaptureBounds, RECT, RawFrame, crop_frame};

#[test]
fn crop_keeps_the_original_frame_pixels_on_a_scaled_secondary_display() {
    let display = CaptureBounds {
        x: -2400,
        y: 0,
        width: 6,
        height: 5,
    };
    let pixels = (0..10)
        .flat_map(|y| (0..12).flat_map(move |x| [x, y, 144, 255]))
        .collect();
    let frame = RawFrame {
        pixels,
        width: 12,
        height: 10,
    };
    let region = RECT {
        left: 1,
        top: 1,
        right: 3,
        bottom: 3,
    };
    let crop = crop_frame(frame, region, &display);
    assert_eq!((crop.width, crop.height), (4, 4));
    assert_eq!(&crop.pixels[..4], &[2, 2, 144, 255]);
    assert_eq!(&crop.pixels[60..], &[5, 5, 144, 255]);
}
