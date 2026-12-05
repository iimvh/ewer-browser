//! The window's icons, drawn as lines so they stay sharp at every scale. Each is laid out on a
//! 24 by 24 grid, with a stroke of 1.5 points, round ends and no fill, like the design.
use eframe::egui::{Color32, Painter, Pos2, Rect, Stroke};

#[derive(Clone, Copy)]
pub enum Icon {
    Back,
    Forward,
    Reload,
    Close,
    Plus,
    History,
    Compose,
    PanelClose,
    FolderPlus,
    Sliders,
    Chat,
    Bot,
}

type Line = Vec<(f32, f32)>;

/// Points on a circle, in degrees, with 0 at the right and angles growing downward as on screen.
fn arc(cx: f32, cy: f32, r: f32, from: f32, to: f32) -> Line {
    let steps = ((to - from).abs() / 12.0).ceil().max(1.0) as usize;
    (0..=steps)
        .map(|i| {
            let a = (from + (to - from) * i as f32 / steps as f32).to_radians();
            (cx + r * a.cos(), cy + r * a.sin())
        })
        .collect()
}

fn rounded(x0: f32, y0: f32, x1: f32, y1: f32, r: f32) -> Line {
    let mut line = arc(x0 + r, y0 + r, r, 180.0, 270.0);
    line.extend(arc(x1 - r, y0 + r, r, 270.0, 360.0));
    line.extend(arc(x1 - r, y1 - r, r, 0.0, 90.0));
    line.extend(arc(x0 + r, y1 - r, r, 90.0, 180.0));
    line.push(line[0]);
    line
}

fn lines(icon: Icon) -> Vec<Line> {
    match icon {
        Icon::Back => vec![vec![(19.0, 12.0), (5.0, 12.0)], vec![(12.0, 19.0), (5.0, 12.0), (12.0, 5.0)]],
        Icon::Forward => vec![vec![(5.0, 12.0), (19.0, 12.0)], vec![(12.0, 5.0), (19.0, 12.0), (12.0, 19.0)]],
        Icon::Reload => {
            let mut circle = arc(12.0, 12.0, 9.0, 0.0, 315.0);
            circle.push((21.0, 8.0));
            vec![circle, vec![(21.0, 3.0), (21.0, 8.0), (16.0, 8.0)]]
        }
        Icon::Close => vec![vec![(18.0, 6.0), (6.0, 18.0)], vec![(6.0, 6.0), (18.0, 18.0)]],
        Icon::Plus => vec![vec![(12.0, 5.0), (12.0, 19.0)], vec![(5.0, 12.0), (19.0, 12.0)]],
        Icon::History => {
            let mut circle = arc(12.0, 12.0, 9.0, 180.0, -135.0);
            circle.push((3.0, 8.0));
            vec![circle, vec![(3.0, 3.0), (3.0, 8.0), (8.0, 8.0)], vec![(12.0, 7.0), (12.0, 12.0), (16.0, 14.0)]]
        }
        Icon::Compose => vec![
            vec![(12.0, 3.0), (5.0, 3.0), (3.0, 5.0), (3.0, 19.0), (5.0, 21.0), (19.0, 21.0), (21.0, 19.0), (21.0, 12.0)],
            vec![(18.4, 2.6), (21.4, 5.6), (12.0, 15.0), (8.0, 16.0), (9.0, 12.0), (18.4, 2.6)],
        ],
        Icon::PanelClose => vec![rounded(3.0, 3.0, 21.0, 21.0, 2.0), vec![(9.0, 3.0), (9.0, 21.0)], vec![(16.0, 15.0), (13.0, 12.0), (16.0, 9.0)]],
        Icon::FolderPlus => vec![
            vec![(20.0, 20.0), (22.0, 18.0), (22.0, 8.0), (20.0, 6.0), (12.1, 6.0), (10.4, 5.1), (9.6, 3.9), (7.9, 3.0), (4.0, 3.0), (2.0, 5.0), (2.0, 18.0), (4.0, 20.0), (20.0, 20.0)],
            vec![(12.0, 10.0), (12.0, 16.0)],
            vec![(9.0, 13.0), (15.0, 13.0)],
        ],
        Icon::Sliders => {
            let ring = |cx: f32, cy: f32| arc(cx, cy, 2.0, 0.0, 360.0);
            vec![
                vec![(4.0, 6.0), (12.0, 6.0)],
                vec![(16.0, 6.0), (20.0, 6.0)],
                vec![(4.0, 12.0), (6.0, 12.0)],
                vec![(10.0, 12.0), (20.0, 12.0)],
                vec![(4.0, 18.0), (14.0, 18.0)],
                vec![(18.0, 18.0), (20.0, 18.0)],
                ring(14.0, 6.0),
                ring(8.0, 12.0),
                ring(16.0, 18.0),
            ]
        }
        Icon::Chat => {
            // A circle open at the lower left, with the tail reaching down to the corner.
            let mut bubble = arc(12.0, 12.0, 9.0, 125.0, -190.0);
            bubble.extend([(2.5, 21.5), (6.8, 19.4)]);
            vec![bubble]
        }
        Icon::Bot => vec![rounded(4.0, 8.0, 20.0, 19.0, 3.0), vec![(12.0, 4.0), (12.0, 8.0)], arc(9.0, 13.5, 0.9, 0.0, 360.0), arc(15.0, 13.5, 0.9, 0.0, 360.0)],
    }
}

/// Draw `icon` in the square `area`, scaled from the 24 point grid.
pub fn paint(painter: &Painter, area: Rect, icon: Icon, colour: Color32) {
    let scale = area.width().min(area.height()) / 24.0;
    let origin = area.center() - eframe::egui::vec2(12.0, 12.0) * scale;
    let stroke = Stroke::new(1.5, colour);
    for line in lines(icon) {
        let points: Vec<Pos2> = line.iter().map(|&(x, y)| origin + eframe::egui::vec2(x, y) * scale).collect();
        painter.add(eframe::egui::Shape::line(points.clone(), stroke));
        // Round ends: a dot as wide as the stroke at each end.
        for end in [points.first(), points.last()].into_iter().flatten() {
            painter.circle_filled(*end, 0.75, colour);
        }
    }
}
