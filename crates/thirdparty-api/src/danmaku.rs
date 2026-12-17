//! 弹幕 -> ASS 字幕（纯逻辑，无 IO）。
//!
//! 坐标按 `PlayResX/PlayResY` 直接写像素：滚动弹幕用 `\move` 横穿屏幕，
//! 顶部/底部弹幕按行堆叠；每条轨道同一时间只放一条，避免互相重叠。

use crate::bili::DanmakuItem;

/// 弹幕样式参数；`font_size` 是 1080p 下的字号，实际字号按画面高度等比缩放。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DanmakuAssOptions {
    pub font_size: u32,
    /// 不透明度（0 全透明，255 不透明）；写入 ASS 时换算成 alpha 字节。
    pub opacity: u8,
    /// 滚动弹幕最大同时条数（同时决定轨道数）。
    pub scroll_count: u32,
    /// 顶部弹幕最大同时条数。
    pub top_count: u32,
    /// 底部弹幕最大同时条数。
    pub bottom_count: u32,
}

impl Default for DanmakuAssOptions {
    fn default() -> Self {
        Self {
            font_size: 38,
            opacity: 180,
            scroll_count: 12,
            top_count: 4,
            bottom_count: 4,
        }
    }
}

const SCROLL_DURATION_SECS: f64 = 8.0;
const FIXED_DURATION_SECS: f64 = 5.0;
const REFERENCE_HEIGHT: f64 = 1080.0;

/// 把一段纯文本转成 ASS 文本：花括号换成全角（避免被当成特效标签），换行写 `\N`。
pub(crate) fn escape_ass_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '{' => out.push('｛'),
            '}' => out.push('｝'),
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                out.push_str("\\N");
            }
            '\n' => out.push_str("\\N"),
            _ => out.push(ch),
        }
    }
    out
}

/// 秒 -> ASS 时间戳 `H:MM:SS.cc`（厘秒）。
pub(crate) fn format_ass_time(seconds: f64) -> String {
    let total_cs = if seconds.is_finite() && seconds > 0.0 {
        (seconds * 100.0).round() as i64
    } else {
        0
    };
    let cs = total_cs % 100;
    let total_secs = total_cs / 100;
    let secs = total_secs % 60;
    let total_mins = total_secs / 60;
    let mins = total_mins % 60;
    let hours = total_mins / 60;
    format!("{hours}:{mins:02}:{secs:02}.{cs:02}")
}

/// B 站十进制颜色（0xRRGGBB）-> ASS 覆盖色 `&HBBGGRR&`。
fn ass_color(color: i64) -> String {
    let rgb = (color & 0x00FF_FFFF) as u32;
    let red = (rgb >> 16) & 0xFF;
    let green = (rgb >> 8) & 0xFF;
    let blue = rgb & 0xFF;
    format!("&H{blue:02X}{green:02X}{red:02X}&")
}

fn effective_font_size(options: &DanmakuAssOptions, height: u32) -> u32 {
    let scaled = options.font_size as f64 * height as f64 / REFERENCE_HEIGHT;
    (scaled.round() as u32).max(1)
}

/// 估算文本像素宽度：ASCII 约 0.55 字宽，其余（中文等）按 1 字宽。
fn estimate_text_width(text: &str, font_size: u32) -> f64 {
    let units: f64 = text
        .chars()
        .map(|ch| if ch.is_ascii() { 0.55 } else { 1.0 })
        .sum();
    (units * font_size as f64).max(font_size as f64)
}

/// 在轨道里找一条已空闲的轨道；找不到返回 `None`（超出同时显示上限，丢弃该条）。
fn allocate_lane(lanes_free_at: &mut [f64], time: f64) -> Option<usize> {
    lanes_free_at
        .iter()
        .position(|free_at| *free_at <= time + 1e-6)
        .map(|index| {
            lanes_free_at[index] = f64::INFINITY;
            index
        })
}

pub fn danmaku_to_ass(
    items: &[DanmakuItem],
    width: u32,
    height: u32,
    options: DanmakuAssOptions,
) -> String {
    let width = width.max(1);
    let height = height.max(1);
    let font_size = effective_font_size(&options, height);
    let line_height = (font_size as f64 * 1.25).ceil().max(1.0) as i32;
    let vertical_margin = ((height as f64 * 0.02).round() as i32).max(4);
    let usable_height = (height as i32 - vertical_margin * 2).max(line_height);
    let total_rows = (usable_height / line_height).max(1) as usize;

    let alpha = 255u8.saturating_sub(options.opacity);
    let outline = ((font_size as f64 / 16.0).round() as i32).max(1);
    let shadow = 1;
    let font_name = "Microsoft YaHei";

    let mut out = String::new();
    out.push_str("[Script Info]\n");
    out.push_str("ScriptType: v4.00+\n");
    out.push_str(&format!("PlayResX: {width}\n"));
    out.push_str(&format!("PlayResY: {height}\n"));
    out.push_str("WrapStyle: 2\n");
    out.push_str("ScaledBorderAndShadow: yes\n");
    out.push_str("\n[V4+ Styles]\n");
    out.push_str("Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n");
    let style_colour = format!("&H{alpha:02X}FFFFFF");
    for (name, alignment) in [
        ("DanmakuScroll", 8),
        ("DanmakuTop", 8),
        ("DanmakuBottom", 2),
    ] {
        out.push_str(&format!(
            "Style: {name},{font_name},{font_size},{style_colour},{style_colour},&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,{outline},{shadow},{alignment},0,0,0,1\n"
        ));
    }
    out.push_str("\n[Events]\n");
    out.push_str(
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n",
    );

    // 按时间排序；同一时间保持输入顺序，轨道分配结果才稳定。
    let mut ordered: Vec<&DanmakuItem> = items
        .iter()
        .filter(|item| item.time.is_finite() && !item.text.trim().is_empty())
        .collect();
    ordered.sort_by(|left, right| {
        left.time
            .partial_cmp(&right.time)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let scroll_lanes = total_rows.min(options.scroll_count as usize);
    let top_lanes = total_rows.min(options.top_count as usize);
    let bottom_lanes = total_rows.min(options.bottom_count as usize);
    let mut scroll_free = vec![f64::NEG_INFINITY; scroll_lanes];
    let mut top_free = vec![f64::NEG_INFINITY; top_lanes];
    let mut bottom_free = vec![f64::NEG_INFINITY; bottom_lanes];

    for item in ordered {
        let time = item.time.max(0.0);
        let text = escape_ass_text(item.text.trim());
        if text.is_empty() {
            continue;
        }
        let colour = ass_color(item.color);
        let start = format_ass_time(time);
        match item.mode {
            1..=3 => {
                let Some(lane) = allocate_lane(&mut scroll_free, time) else {
                    continue;
                };
                scroll_free[lane] = time + SCROLL_DURATION_SECS;
                let text_width = estimate_text_width(item.text.trim(), font_size);
                let half = (text_width / 2.0).round() as i32;
                let x1 = width as i32 + half;
                let x2 = -half;
                let y = vertical_margin + lane as i32 * line_height;
                let end = format_ass_time(time + SCROLL_DURATION_SECS);
                out.push_str(&format!(
                    "Dialogue: 0,{start},{end},DanmakuScroll,,0,0,0,,{{\\move({x1},{y},{x2},{y})\\c{colour}}}{text}\n"
                ));
            }
            4 => {
                let Some(lane) = allocate_lane(&mut bottom_free, time) else {
                    continue;
                };
                bottom_free[lane] = time + FIXED_DURATION_SECS;
                let x = width as i32 / 2;
                let y = height as i32 - vertical_margin - lane as i32 * line_height;
                let end = format_ass_time(time + FIXED_DURATION_SECS);
                out.push_str(&format!(
                    "Dialogue: 0,{start},{end},DanmakuBottom,,0,0,0,,{{\\pos({x},{y})\\c{colour}}}{text}\n"
                ));
            }
            5 => {
                let Some(lane) = allocate_lane(&mut top_free, time) else {
                    continue;
                };
                top_free[lane] = time + FIXED_DURATION_SECS;
                let x = width as i32 / 2;
                let y = vertical_margin + lane as i32 * line_height;
                let end = format_ass_time(time + FIXED_DURATION_SECS);
                out.push_str(&format!(
                    "Dialogue: 0,{start},{end},DanmakuTop,,0,0,0,,{{\\pos({x},{y})\\c{colour}}}{text}\n"
                ));
            }
            // 6/7/9（逆向/高级/BAS）与 8（代码弹幕）不支持，直接忽略。
            _ => {}
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(time: f64, mode: i64, color: i64, text: &str) -> DanmakuItem {
        DanmakuItem {
            time,
            mode,
            size: 25,
            color,
            text: text.to_string(),
        }
    }

    #[test]
    fn ass_header_declares_resolution_and_styles() {
        let ass = danmaku_to_ass(
            &[item(1.0, 1, 16777215, "hello")],
            1920,
            1080,
            DanmakuAssOptions::default(),
        );
        assert!(ass.contains("ScriptType: v4.00+"));
        assert!(ass.contains("PlayResX: 1920"));
        assert!(ass.contains("PlayResY: 1080"));
        assert!(ass.contains("Style: DanmakuScroll,Microsoft YaHei,38,"));
        assert!(ass.contains("Style: DanmakuTop,Microsoft YaHei,38,"));
        assert!(ass.contains("Style: DanmakuBottom,Microsoft YaHei,38,"));
        assert!(ass.contains("[Events]"));
        assert!(ass.contains("Format: Layer, Start, End, Style"));
    }

    #[test]
    fn ass_font_size_scales_with_height() {
        let ass = danmaku_to_ass(&[], 1280, 720, DanmakuAssOptions::default());
        // 38 * 720 / 1080 = 25.33 -> 25
        assert!(
            ass.contains("Style: DanmakuScroll,Microsoft YaHei,25,"),
            "{ass}"
        );
    }

    #[test]
    fn ass_emits_one_dialogue_per_scroll_top_bottom_comment() {
        let items = vec![
            item(1.0, 1, 16777215, "scroll"),
            item(1.0, 5, 16711680, "top"),
            item(1.0, 4, 255, "bottom"),
        ];
        let ass = danmaku_to_ass(&items, 1920, 1080, DanmakuAssOptions::default());
        let dialogues: Vec<&str> = ass
            .lines()
            .filter(|line| line.starts_with("Dialogue:"))
            .collect();
        assert_eq!(dialogues.len(), 3);
        assert!(dialogues[0].contains(",DanmakuScroll,"));
        assert!(dialogues[0].contains("\\move("));
        assert!(dialogues[1].contains(",DanmakuTop,"));
        assert!(dialogues[1].contains("\\pos("));
        assert!(dialogues[2].contains(",DanmakuBottom,"));
        assert!(dialogues[2].contains("\\pos("));
        assert!(dialogues[0].starts_with("Dialogue: 0,0:00:01.00,0:00:09.00,"));
    }

    #[test]
    fn ass_ignores_unsupported_modes_and_empty_text() {
        let items = vec![
            item(1.0, 6, 0xFFFFFF, "reverse"),
            item(2.0, 7, 0xFFFFFF, "advanced"),
            item(3.0, 8, 0xFFFFFF, "code"),
            item(4.0, 9, 0xFFFFFF, "bas"),
            item(5.0, 1, 0xFFFFFF, "   "),
            item(6.0, 1, 0xFFFFFF, "kept"),
        ];
        let ass = danmaku_to_ass(&items, 1920, 1080, DanmakuAssOptions::default());
        assert_eq!(
            ass.lines()
                .filter(|line| line.starts_with("Dialogue:"))
                .count(),
            1
        );
        assert!(ass.contains("kept"));
        assert!(!ass.contains("reverse"));
        assert!(!ass.contains("advanced"));
        assert!(!ass.contains("code"));
        assert!(!ass.contains("bas"));
    }

    #[test]
    fn ass_escapes_braces_and_newlines() {
        let ass = danmaku_to_ass(
            &[item(0.5, 1, 0xFFFFFF, "{tag}\nsecond\r\nthird")],
            1920,
            1080,
            DanmakuAssOptions::default(),
        );
        assert!(ass.contains("｛tag｝\\Nsecond\\Nthird"));
        assert!(!ass.contains("{tag}"));
    }

    #[test]
    fn ass_colours_convert_to_bbggrr() {
        let items = vec![
            item(1.0, 1, 16777215, "white"),
            item(2.0, 1, 16711680, "red"),
            item(3.0, 1, 255, "blue"),
        ];
        let ass = danmaku_to_ass(&items, 1920, 1080, DanmakuAssOptions::default());
        assert!(ass.contains("\\c&HFFFFFF&}white"));
        assert!(ass.contains("\\c&H0000FF&}red"));
        assert!(ass.contains("\\c&HFF0000&}blue"));
    }

    #[test]
    fn ass_limits_simultaneous_comments_per_band() {
        let options = DanmakuAssOptions {
            scroll_count: 2,
            top_count: 1,
            bottom_count: 0,
            ..DanmakuAssOptions::default()
        };
        let mut items = Vec::new();
        for index in 0..6 {
            items.push(item(1.0, 1, 0xFFFFFF, &format!("scroll-{index}")));
        }
        items.push(item(1.0, 5, 0xFFFFFF, "top-1"));
        items.push(item(1.0, 5, 0xFFFFFF, "top-2"));
        items.push(item(1.0, 4, 0xFFFFFF, "bottom-1"));
        let ass = danmaku_to_ass(&items, 1920, 1080, options);
        let dialogues: Vec<&str> = ass
            .lines()
            .filter(|line| line.starts_with("Dialogue:"))
            .collect();
        assert_eq!(dialogues.len(), 3, "{dialogues:?}");
        assert!(dialogues.iter().any(|line| line.contains("scroll-0")));
        assert!(dialogues.iter().any(|line| line.contains("scroll-1")));
        assert!(dialogues.iter().any(|line| line.contains("top-1")));
        assert!(!ass.contains("scroll-2"));
        assert!(!ass.contains("top-2"));
        assert!(!ass.contains("bottom-1"));
    }

    #[test]
    fn ass_reuses_scroll_lane_after_comment_fully_crosses() {
        let options = DanmakuAssOptions {
            scroll_count: 1,
            ..DanmakuAssOptions::default()
        };
        let items = vec![
            item(1.0, 1, 0xFFFFFF, "first"),
            item(5.0, 1, 0xFFFFFF, "too-early"),
            item(9.5, 1, 0xFFFFFF, "second"),
        ];
        let ass = danmaku_to_ass(&items, 1920, 1080, options);
        assert!(ass.contains("first"));
        assert!(!ass.contains("too-early"));
        assert!(ass.contains("second"));
    }

    #[test]
    fn ass_alpha_reflects_opacity_option() {
        let ass = danmaku_to_ass(
            &[],
            1920,
            1080,
            DanmakuAssOptions {
                opacity: 180,
                ..DanmakuAssOptions::default()
            },
        );
        // 255 - 180 = 75 = 0x4B
        assert!(ass.contains("&H4BFFFFFF"), "{ass}");
    }
}
