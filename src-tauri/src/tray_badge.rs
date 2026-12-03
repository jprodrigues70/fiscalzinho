use tauri::image::Image;

const SIZE: usize = 64;
const BADGE_HEIGHT: usize = 34;
const GLYPHS: [[u8; 5]; 11] = [
    [7, 5, 5, 5, 7], // 0
    [2, 6, 2, 2, 7], // 1
    [7, 1, 7, 4, 7], // 2
    [7, 1, 7, 1, 7], // 3
    [5, 5, 7, 1, 1], // 4
    [7, 4, 7, 1, 7], // 5
    [7, 4, 7, 5, 7], // 6
    [7, 1, 2, 2, 2], // 7
    [7, 5, 7, 5, 7], // 8
    [7, 5, 7, 1, 7], // 9
    [0, 2, 7, 2, 0], // +
];

pub fn icon(base: &Image<'_>, count: u32) -> Image<'static> {
    let label = if count > 99 { "99+".to_owned() } else { count.to_string() };
    let scale = if label.len() == 1 { 5 } else { 4 };
    let advance = 4 * scale;
    let text_width = label.len() * advance - scale;
    let badge_width = (text_width + 12).max(BADGE_HEIGHT);
    let badge_left = SIZE - badge_width;
    let left = badge_left + (badge_width - text_width) / 2;
    let top = (BADGE_HEIGHT - 5 * scale) / 2;

    let mut pixels = vec![0; SIZE * SIZE * 4];
    const BASE_SIZE: usize = 56;
    let width = base.width() as usize;
    let height = base.height() as usize;
    for y in 0..BASE_SIZE {
        for x in 0..BASE_SIZE {
            let source = (y * height / BASE_SIZE * width + x * width / BASE_SIZE) * 4;
            let target = ((y + SIZE - BASE_SIZE) * SIZE + x) * 4;
            pixels[target..target + 4].copy_from_slice(&base.rgba()[source..source + 4]);
        }
    }
    let mut paint = |x: usize, y: usize, color: [u8; 4]| {
        let offset = (y * SIZE + x) * 4;
        pixels[offset..offset + 4].copy_from_slice(&color);
    };
    for y in 0..BADGE_HEIGHT {
        for x in badge_left..SIZE {
            let dx = x.abs_diff(x.clamp(badge_left + 16, SIZE - 17));
            let dy = y.abs_diff(y.clamp(16, 17));
            let distance = dx * dx + dy * dy;
            if distance <= 16 * 16 {
                let color = if distance <= 14 * 14 { [209, 33, 64, 255] } else { [97, 19, 43, 255] };
                paint(x, y, color);
            }
        }
    }
    for (index, digit) in label.bytes().enumerate() {
        let glyph = if digit == b'+' { 10 } else { usize::from(digit - b'0') };
        for (row, bits) in GLYPHS[glyph].into_iter().enumerate() {
            for column in 0..3 {
                if bits & (4 >> column) == 0 { continue }
                let x = left + index * advance + column * scale;
                let y = top + row * scale;
                for dy in 0..scale {
                    for dx in 0..scale {
                        paint(x + dx, y + dy, [255, 255, 255, 255]);
                    }
                }
            }
        }
    }
    Image::new_owned(pixels, SIZE as u32, SIZE as u32)
}

#[cfg(test)]
mod tests {
    use super::icon;
    use tauri::image::Image;

    #[test]
    fn shows_distinct_counts_and_caps_at_ninety_nine_plus() {
        let base = Image::new(&[215, 250, 133, 255], 1, 1);
        assert_ne!(icon(&base, 1).rgba(), icon(&base, 2).rgba());
        assert_ne!(icon(&base, 99).rgba(), icon(&base, 100).rgba());
        assert_eq!(icon(&base, 100).rgba(), icon(&base, u32::MAX).rgba());
        let result = icon(&base, 83);
        assert_eq!(&result.rgba()[((63 * 64 + 5) * 4)..((63 * 64 + 6) * 4)], base.rgba());
        assert!(result.rgba().chunks_exact(4).any(|pixel| pixel == [209, 33, 64, 255]));
    }
}
