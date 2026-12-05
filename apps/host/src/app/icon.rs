//! The window and taskbar icon: the Zic mark on a dark tile, drawn in code so no image file ships.
//! The shapes are those of `apps/site/favicon.svg`.

use eframe::egui::IconData;

/// How much of a pixel lies inside a shape whose edge is `distance` pixels away (negative inside).
fn coverage(distance: f32) -> f32 {
    (0.5 - distance).clamp(0.0, 1.0)
}

/// Distance from `p` to a rounded rectangle with centre `c`, half sizes `h` and corner radius `r`.
fn rounded(p: (f32, f32), c: (f32, f32), h: (f32, f32), r: f32) -> f32 {
    let (qx, qy) = ((p.0 - c.0).abs() - (h.0 - r), (p.1 - c.1).abs() - (h.1 - r));
    (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt() + qx.max(qy).min(0.0) - r
}

pub fn data(size: u32) -> IconData {
    // Everything is measured in the 40 unit square of the SVG, then scaled to pixels.
    let unit = size as f32 / 40.0;
    let mark = 0.86;
    let (tile, ink, paper) = ([12.0, 12.0, 15.0], [244.0, 244.0, 245.0], 255.0);
    let mut rgba = Vec::with_capacity((size * size * 4) as usize);
    for y in 0..size {
        for x in 0..size {
            let u = ((x as f32 + 0.5) / unit, (y as f32 + 0.5) / unit);
            let shape = coverage(rounded(u, (20.0, 20.0), (20.0, 20.0), 10.0) * unit);
            let g = ((u.0 - 2.5) / mark, (u.1 - 2.5) / mark);
            let px = unit * mark;
            // A thin ring, with a rounded square cut out of it, and the solid square in front.
            let ring = coverage(
                (((g.0 - 16.0).powi(2) + (g.1 - 16.0).powi(2)).sqrt() - 12.5).abs() * px - 1.2 * px,
            );
            let cut = coverage(rounded(g, (26.0, 26.0), (12.8, 12.8), 8.6) * px);
            let solid = coverage(rounded(g, (26.0, 26.0), (10.0, 10.0), 6.0) * px);
            let level = (ring * (1.0 - cut)).max(solid);
            let channel = |i: usize| (tile[i] * (1.0 - level) + ink[i] * level) as u8;
            rgba.extend_from_slice(&[channel(0), channel(1), channel(2), (shape * paper) as u8]);
        }
    }
    IconData {
        rgba,
        width: size,
        height: size,
    }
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
            encoder
                .write_header()
                .unwrap()
                .write_image_data(&data(size).rgba)
                .unwrap();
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

    const FILE: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packaging/windows/zic.ico"
    );

    /// The file the `.exe` carries. Run `ZIC_WRITE_ICON=1 cargo test icon_file` to redraw it.
    #[test]
    fn the_icon_file_matches_the_drawing() {
        if std::env::var_os("ZIC_WRITE_ICON").is_some() {
            std::fs::write(FILE, ico()).unwrap();
        }
        assert!(
            std::fs::read(FILE).expect("packaging/windows/zic.ico") == ico(),
            "zic.ico is out of date"
        );
    }

    #[test]
    fn the_tile_is_rounded_and_the_square_is_light_on_it() {
        let icon = data(64);
        assert_eq!(icon.rgba.len(), 64 * 64 * 4);
        let pixel = |x: usize, y: usize| &icon.rgba[(y * 64 + x) * 4..][..4];
        assert_eq!(pixel(0, 0)[3], 0, "the corner is clear");
        assert_eq!(pixel(32, 3)[3], 255, "the tile is solid");
        assert!(pixel(32, 3)[0] < 40, "the tile is dark");
        // The solid square is centred at 65% of the width and height.
        assert!(pixel(42, 42)[0] > 200, "the square is light");
    }
}
