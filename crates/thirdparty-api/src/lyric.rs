//! LRC 歌词 -> ASS 字幕、ffmpeg 滤镜路径转义与 HLS 索引拼接（纯逻辑，无 IO）。

use std::collections::HashMap;

use crate::danmaku::{escape_ass_text, format_ass_time};

const REFERENCE_HEIGHT: f64 = 1080.0;
const LYRIC_FONT_AT_1080: f64 = 54.0;
const TRANSLATION_SCALE: f64 = 0.75;
const DEFAULT_LAST_DURATION_SECS: f64 = 5.0;

struct LrcLine {
    time_ms: i64,
    text: String,
}

/// 解析 `[mm:ss.xx]` 时间戳；元数据标签（`[ti:]` 等）返回 `None`。
fn parse_timestamp(tag: &str) -> Option<i64> {
    let (minutes_part, rest) = tag.split_once(':')?;
    if minutes_part.is_empty() || !minutes_part.chars().all(|ch| ch.is_ascii_digit()) {
        return None;
    }
    let minutes = minutes_part.parse::<i64>().ok()?;
    let (seconds_part, fraction_part) = match rest.split_once('.') {
        Some((seconds, fraction)) => (seconds, Some(fraction)),
        None => (rest, None),
    };
    if seconds_part.is_empty() || !seconds_part.chars().all(|ch| ch.is_ascii_digit()) {
        return None;
    }
    let seconds = seconds_part.parse::<i64>().ok()?;
    let fraction = match fraction_part {
        Some(fraction) => {
            if fraction.is_empty() || !fraction.chars().all(|ch| ch.is_ascii_digit()) {
                return None;
            }
            let digits: String = fraction.chars().take(3).collect();
            let padded = format!("{digits:0<3}");
            padded.parse::<i64>().ok()?
        }
        None => 0,
    };
    Some(minutes * 60_000 + seconds * 1_000 + fraction)
}

fn parse_lrc(lrc: &str) -> Vec<LrcLine> {
    let mut lines = Vec::new();
    for raw in lrc.lines() {
        let mut rest = raw.trim_start();
        let mut timestamps = Vec::new();
        while rest.starts_with('[') {
            let Some(end) = rest.find(']') else {
                break;
            };
            let tag = &rest[1..end];
            match parse_timestamp(tag) {
                Some(time_ms) => {
                    timestamps.push(time_ms);
                    rest = rest[end + 1..].trim_start();
                }
                // 元数据标签：整行跳过（时间戳之前的标签不可能属于歌词）。
                None => break,
            }
        }
        if timestamps.is_empty() {
            continue;
        }
        let text = rest.trim();
        if text.is_empty() {
            continue;
        }
        for time_ms in timestamps {
            lines.push(LrcLine {
                time_ms,
                text: text.to_string(),
            });
        }
    }
    lines.sort_by_key(|line| line.time_ms);
    lines
}

fn translation_map(translation: Option<&str>) -> HashMap<i64, String> {
    let mut map = HashMap::new();
    let Some(translation) = translation else {
        return map;
    };
    for line in parse_lrc(translation) {
        map.entry(line.time_ms)
            .and_modify(|existing: &mut String| {
                existing.push('\n');
                existing.push_str(&line.text);
            })
            .or_insert(line.text);
    }
    map
}

fn effective_font_size(height: u32) -> u32 {
    (LYRIC_FONT_AT_1080 * height as f64 / REFERENCE_HEIGHT)
        .round()
        .max(1.0) as u32
}

fn estimate_width(text: &str, font_size: u32) -> f64 {
    let units: f64 = text
        .chars()
        .map(|ch| if ch.is_ascii() { 0.55 } else { 1.0 })
        .sum();
    units * font_size as f64
}

/// 按估算字宽在 `max_width` 内换行（用真实换行分隔，稍后由 ASS 转义成 `\N`）。
fn wrap_text(text: &str, font_size: u32, max_width: f64) -> String {
    let mut wrapped_lines = Vec::new();
    for raw_line in text.lines() {
        let raw_line = raw_line.trim();
        if raw_line.is_empty() {
            continue;
        }
        let mut current = String::new();
        let mut current_width = 0.0;
        for ch in raw_line.chars() {
            let char_width = estimate_width(&ch.to_string(), font_size);
            if !current.is_empty() && current_width + char_width > max_width {
                wrapped_lines.push(std::mem::take(&mut current));
                current_width = 0.0;
            }
            current.push(ch);
            current_width += char_width;
        }
        if !current.is_empty() {
            wrapped_lines.push(current);
        }
    }
    wrapped_lines.join("\n")
}

/// LRC 文本 -> ASS 字幕：底部对齐，翻译按时间戳合并在原句下方（更小、更淡）。
pub fn lrc_to_ass(lrc: &str, translation: Option<&str>, width: u32, height: u32) -> String {
    let width = width.max(1);
    let height = height.max(1);
    let font_size = effective_font_size(height);
    let translation_size = ((font_size as f64 * TRANSLATION_SCALE).round() as u32).max(1);
    let horizontal_margin = (width / 12).max(16);
    let vertical_margin = (height / 10).max(16);
    let max_width = (width as f64 - horizontal_margin as f64 * 2.0).max(font_size as f64);
    let outline = ((font_size as f64 / 16.0).round() as i32).max(1);

    let mut out = String::new();
    out.push_str("[Script Info]\n");
    out.push_str("ScriptType: v4.00+\n");
    out.push_str(&format!("PlayResX: {width}\n"));
    out.push_str(&format!("PlayResY: {height}\n"));
    // 我们已经按宽度手动换行，关掉 libass 自动折行避免二次断行。
    out.push_str("WrapStyle: 2\n");
    out.push_str("ScaledBorderAndShadow: yes\n");
    out.push_str("\n[V4+ Styles]\n");
    out.push_str("Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n");
    out.push_str(&format!(
        "Style: Lyric,Microsoft YaHei,{font_size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,{outline},1,2,{horizontal_margin},{horizontal_margin},{vertical_margin},1\n"
    ));
    out.push_str("\n[Events]\n");
    out.push_str(
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n",
    );

    let lines = parse_lrc(lrc);
    let translations = translation_map(translation);
    for (index, line) in lines.iter().enumerate() {
        let next_time = lines[index + 1..]
            .iter()
            .map(|candidate| candidate.time_ms)
            .find(|time| *time > line.time_ms);
        let end_ms =
            next_time.unwrap_or(line.time_ms + (DEFAULT_LAST_DURATION_SECS * 1000.0) as i64);
        let start = format_ass_time(line.time_ms as f64 / 1000.0);
        let end = format_ass_time(end_ms as f64 / 1000.0);
        let main_text = escape_ass_text(&wrap_text(&line.text, font_size, max_width));
        let mut dialogue_text = main_text;
        if let Some(translated) = translations.get(&line.time_ms) {
            let translated = escape_ass_text(&wrap_text(translated, translation_size, max_width));
            if !translated.is_empty() {
                dialogue_text.push_str(&format!(
                    "\\N{{\\fs{translation_size}\\alpha&H60&}}{translated}"
                ));
            }
        }
        out.push_str(&format!(
            "Dialogue: 0,{start},{end},Lyric,,0,0,0,,{dialogue_text}\n"
        ));
    }
    out
}

/// ffmpeg 滤镜参数转义：反斜杠、冒号、单引号按滤镜语法转义后用单引号包裹。
pub fn escape_ass_path(path: &str) -> String {
    let mut escaped = String::with_capacity(path.len() + 2);
    escaped.push('\'');
    for ch in path.chars() {
        match ch {
            '\\' => escaped.push_str("\\\\"),
            ':' => escaped.push_str("\\:"),
            '\'' => escaped.push_str("\\'"),
            _ => escaped.push(ch),
        }
    }
    escaped.push('\'');
    escaped
}

/// 拼接多首歌的 HLS VOD 播放列表。
///
/// 每个条目是一首歌（总时长、该歌的所有分片文件），分片时长按分片数量均分；
/// 除第一首外，每首歌的第一个分片前插入 `#EXT-X-DISCONTINUITY`。
pub fn hls_index(entries: &[(f64, Vec<String>)], target_duration: f64) -> String {
    let target = if target_duration.is_finite() && target_duration > 0.0 {
        target_duration.ceil() as u64
    } else {
        1
    };
    let mut out = String::new();
    out.push_str("#EXTM3U\n");
    out.push_str("#EXT-X-VERSION:3\n");
    out.push_str(&format!("#EXT-X-TARGETDURATION:{target}\n"));
    out.push_str("#EXT-X-MEDIA-SEQUENCE:0\n");
    out.push_str("#EXT-X-PLAYLIST-TYPE:VOD\n");
    let mut first_song = true;
    for (duration, segments) in entries {
        if segments.is_empty() {
            continue;
        }
        if !first_song {
            out.push_str("#EXT-X-DISCONTINUITY\n");
        }
        first_song = false;
        let total = if duration.is_finite() && *duration > 0.0 {
            *duration
        } else {
            0.0
        };
        let per_segment = total / segments.len() as f64;
        for segment in segments {
            out.push_str(&format!("#EXTINF:{per_segment:.3},\n{segment}\n"));
        }
    }
    out.push_str("#EXT-X-ENDLIST\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const LRC: &str = "[ti:Test Song]\n[ar:Someone]\n[by:lrc]\n[00:01.00]First line\n[00:05.50]Second line\n[00:09.25]Third line\n";
    const TRANS: &str = "[00:01.00]第一行\n[00:05.50]第二行\n";

    #[test]
    fn lrc_parses_timestamps_and_skips_metadata() {
        let lines = parse_lrc(LRC);
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].time_ms, 1000);
        assert_eq!(lines[0].text, "First line");
        assert_eq!(lines[1].time_ms, 5500);
        assert_eq!(lines[2].time_ms, 9250);
        assert!(lines.iter().all(|line| !line.text.contains("ti:")));
    }

    #[test]
    fn lrc_supports_multiple_timestamps_and_millisecond_precision() {
        let lines = parse_lrc("[00:01.5][00:03.250]Repeated\n[00:02]No fraction\n");
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].time_ms, 1500);
        assert_eq!(lines[1].time_ms, 2000);
        assert_eq!(lines[2].time_ms, 3250);
        assert_eq!(lines[0].text, "Repeated");
    }

    #[test]
    fn ass_output_has_header_and_one_dialogue_per_line() {
        let ass = lrc_to_ass(LRC, None, 1280, 720);
        assert!(ass.contains("PlayResX: 1280"));
        assert!(ass.contains("PlayResY: 720"));
        assert!(ass.contains("Style: Lyric,Microsoft YaHei,"));
        let dialogues: Vec<&str> = ass
            .lines()
            .filter(|line| line.starts_with("Dialogue:"))
            .collect();
        assert_eq!(dialogues.len(), 3);
        assert!(dialogues[0].starts_with("Dialogue: 0,0:00:01.00,0:00:05.50,Lyric,"));
        assert!(dialogues[0].ends_with("First line"));
        assert!(dialogues[2].starts_with("Dialogue: 0,0:00:09.25,0:00:14.25,Lyric,"));
    }

    #[test]
    fn ass_merges_translation_by_timestamp_below_main_line() {
        let ass = lrc_to_ass(LRC, Some(TRANS), 1280, 720);
        let dialogues: Vec<&str> = ass
            .lines()
            .filter(|line| line.starts_with("Dialogue:"))
            .collect();
        assert!(dialogues[0].contains("First line\\N{\\fs"));
        assert!(dialogues[0].contains("}第一行"));
        assert!(dialogues[1].contains("Second line\\N{\\fs"));
        assert!(dialogues[1].contains("}第二行"));
        assert!(!dialogues[2].contains("\\fs"));
    }

    #[test]
    fn ass_wraps_long_lines_to_width() {
        let long_line = "很长的歌词".repeat(60);
        let ass = lrc_to_ass(&format!("[00:00.00]{long_line}\n"), None, 640, 360);
        let dialogue = ass
            .lines()
            .find(|line| line.starts_with("Dialogue:"))
            .unwrap();
        let body = dialogue.splitn(10, ',').nth(9).unwrap_or(dialogue);
        assert!(body.contains("\\N"), "{body}");
        // 640 宽、18 号字、左右各 53 边距：每行最多约 29 个汉字。
        let chunks: Vec<&str> = body.split("\\N").collect();
        assert!(chunks.len() > 5);
        assert!(chunks.iter().all(|chunk| chunk.chars().count() <= 29));
    }

    #[test]
    fn ass_escapes_braces_in_lyrics() {
        let ass = lrc_to_ass("[00:00.00]{evil} line\n", None, 1280, 720);
        assert!(ass.contains("｛evil｝ line"));
        assert!(!ass.contains("{evil}"));
    }

    #[test]
    fn escape_ass_path_escapes_special_chars_and_quotes() {
        assert_eq!(
            escape_ass_path(r"C:\Users\a b\danmaku.ass"),
            r"'C\:\\Users\\a b\\danmaku.ass'"
        );
        assert_eq!(escape_ass_path(r"D:\it's\a.ass"), r"'D\:\\it\'s\\a.ass'");
        assert_eq!(escape_ass_path("plain.ass"), "'plain.ass'");
    }

    #[test]
    fn hls_index_has_header_discontinuities_and_segments() {
        let entries = vec![
            (
                12.5,
                vec!["s1_00000.ts".to_string(), "s1_00001.ts".to_string()],
            ),
            (30.0, vec!["s2_00000.ts".to_string()]),
        ];
        let index = hls_index(&entries, 6.2);
        let expected = "#EXTM3U\n\
#EXT-X-VERSION:3\n\
#EXT-X-TARGETDURATION:7\n\
#EXT-X-MEDIA-SEQUENCE:0\n\
#EXT-X-PLAYLIST-TYPE:VOD\n\
#EXTINF:6.250,\n\
s1_00000.ts\n\
#EXTINF:6.250,\n\
s1_00001.ts\n\
#EXT-X-DISCONTINUITY\n\
#EXTINF:30.000,\n\
s2_00000.ts\n\
#EXT-X-ENDLIST\n";
        assert_eq!(index, expected);
    }

    #[test]
    fn hls_index_rounds_target_duration_and_handles_single_song() {
        let entries = vec![(4.0, vec!["only_00000.ts".to_string()])];
        let index = hls_index(&entries, 4.0);
        assert!(index.contains("#EXT-X-TARGETDURATION:4\n"));
        assert!(!index.contains("#EXT-X-DISCONTINUITY"));
        assert!(index.contains("#EXTINF:4.000,\nonly_00000.ts\n"));
    }
}
