//! The window and taskbar icon: the white tile with `>_` that the header shows, drawn in code so
//! no image file ships.

use eframe::egui::IconData;

/// Distance from `p` to the segment `a`–`b`.
fn segment(p: (f32, f32), a: (f32, f32), b: (f32, f32)) -> f32 {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let t = (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
    ((p.0 - a.0 - t * dx).powi(2) + (p.1 - a.1 - t * dy).powi(2)).sqrt()
}

/// How much of a pixel lies inside a shape whose edge is `distance` pixels away (negative inside).
fn coverage(distance: f32) -> f32 {
    (0.5 - distance).clamp(0.0, 1.0)
}

pub fn data(size: u32) -> IconData {
    let side = size as f32;
    let tile = 0.5 * side;
    let corner = 0.22 * side;
    let stroke = 0.075 * side / 2.0;
    let chevron = [((0.30, 0.33), (0.51, 0.50)), ((0.51, 0.50), (0.30, 0.67))];
    let underscore = ((0.55, 0.69), (0.75, 0.69));
    let mut rgba = Vec::with_capacity((size * size * 4) as usize);
    for y in 0..size {
        for x in 0..size {
            let p = (x as f32 + 0.5, y as f32 + 0.5);
            let (qx, qy) = ((p.0 - tile).abs() - (tile - corner), (p.1 - tile).abs() - (tile - corner));
            let outside = (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt();
            let shape = coverage(outside + qx.max(qy).min(0.0) - corner);
            let scaled = |a: (f32, f32)| (a.0 * side, a.1 * side);
            let ink = chevron
                .iter()
                .chain(std::iter::once(&underscore))
                .map(|&(a, b)| coverage(segment(p, scaled(a), scaled(b)) - stroke))
                .fold(0.0, f32::max);
            let level = (235.0 * (1.0 - ink) + 9.0 * ink) as u8;
            rgba.extend_from_slice(&[level, level, (240.0 * (1.0 - ink) + 10.0 * ink) as u8, (shape * 255.0) as u8]);
        }
    }
    IconData { rgba, width: size, height: size }
}

/// The `.ico` file of the executable: PNG pictures at the sizes Windows asks for.
#[cfg(test)]
fn ico() -> Vec<u8> {
    let pictures: Vec<(u32, Vec<u8>)> = [16u32, 24, 32, 48, 64, 128, 256]
        .into_iter()
        .map(|size| {
            let mut bytes = Vec::new();
            let mut encoder = png::Encoder::new(&mut bytes, size, size);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            encoder.set_compression(png::Compression::High);
            encoder.write_header().unwrap().write_image_data(&data(size).rgba).unwrap();
            (size, bytes)
        })
        .collect();
    let mut file = vec![0, 0, 1, 0];
    file.extend((pictures.len() as u16).to_le_bytes());
    let mut offset = 6 + 16 * pictures.len() as u32;
    for (size, bytes) in &pictures {
        let side = if *size == 256 { 0 } else { *size as u8 };
        file.extend([side, side, 0, 0, 1, 0, 32, 0]);
        file.extend((bytes.len() as u32).to_le_bytes());
        file.extend(offset.to_le_bytes());
        offset += bytes.len() as u32;
    }
    for (_, bytes) in pictures {
        file.extend(bytes);
    }
    file
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../packaging/windows/ewer.ico");

    /// The file the `.exe` carries. Run `EWER_WRITE_ICON=1 cargo test icon_file` to redraw it.
    #[test]
    fn the_icon_file_matches_the_drawing() {
        if std::env::var_os("EWER_WRITE_ICON").is_some() {
            std::fs::write(FILE, ico()).unwrap();
        }
        assert!(std::fs::read(FILE).expect("packaging/windows/ewer.ico") == ico(), "ewer.ico is out of date");
    }

    #[test]
    fn the_tile_is_rounded_and_the_prompt_is_dark_on_it() {
        let icon = data(64);
        assert_eq!(icon.rgba.len(), 64 * 64 * 4);
        let pixel = |x: usize, y: usize| &icon.rgba[(y * 64 + x) * 4..][..4];
        assert_eq!(pixel(0, 0)[3], 0, "the corner is clear");
        assert_eq!(pixel(32, 4)[3], 255, "the tile is solid");
        assert!(pixel(32, 4)[0] > 200, "the tile is light");
        // The underscore sits at 69% down, from 55% to 75% across.
        assert!(pixel(42, 44)[0] < 60, "the underscore is dark");
    }
}
