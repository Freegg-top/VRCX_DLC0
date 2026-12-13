//! 移动端命令面守卫测试。
//!
//! 覆盖三件事：
//! 1. `mobile_builder()` 注册的命令集合是 `builder()`（桌面全集）的子集；
//! 2. 移动命令的源码函数体内不出现桌面宿主能力守卫；
//! 3. 若 `src/platform/tauri/bindings.mobile.ts` 已生成，其命令名集合与移动命令集合一致。
//!
//! 另外用 `src/platform/tauri/bindings.ts`（桌面 bindings）反向校验桌面命令全集
//! 与改动前一致。
//!
//! 源码扫描规则（第 2 项）：
//! - 只检查 `src-tauri/src/commands/**/*.rs` 中带 `#[tauri::command]` 属性的函数；
//! - 函数体从 `fn <name>` 之后第一个 `{` 开始做花括号配对，扫描时跳过行注释、
//!   块注释（支持嵌套）、普通字符串与 raw 字符串；
//! - 函数体内出现 `require_host_capability` 子串即判定使用了桌面能力守卫
//!   （同时覆盖 `require_host_capability(...)` 与
//!   `require_host_capability_supported(...)`）。

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

fn src_tauri_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn workspace_root() -> PathBuf {
    src_tauri_dir()
        .parent()
        .expect("src-tauri 必须位于 workspace 内")
        .to_path_buf()
}

fn read_file(path: &Path) -> String {
    std::fs::read_to_string(path)
        .unwrap_or_else(|error| panic!("读取 {} 失败: {error}", path.display()))
}

/// `bindings_export.rs` 中三组命令清单的源码视图（保留完整 `commands::...` 路径）。
struct CommandSurfaces {
    shared: BTreeSet<String>,
    desktop_only: BTreeSet<String>,
    mobile_only: BTreeSet<String>,
}

impl CommandSurfaces {
    fn desktop(&self) -> BTreeSet<String> {
        self.shared
            .iter()
            .chain(self.desktop_only.iter())
            .chain(self.mobile_only.iter())
            .cloned()
            .collect()
    }

    fn mobile(&self) -> BTreeSet<String> {
        self.shared
            .iter()
            .chain(self.mobile_only.iter())
            .cloned()
            .collect()
    }
}

fn parse_command_surfaces() -> CommandSurfaces {
    let path = src_tauri_dir().join("src/bindings_export.rs");
    let source = read_file(&path);

    // 跳过 `macro_rules! define_command_surfaces` 定义，只解析后面的调用。
    let invocation_start = source
        .find("\ndefine_command_surfaces! {")
        .unwrap_or_else(|| panic!("{} 中找不到 define_command_surfaces! 调用", path.display()));
    let invocation = &source[invocation_start..];
    let invocation_end = invocation.find("\n}\n").unwrap_or_else(|| {
        panic!(
            "{} 中 define_command_surfaces! 调用没有闭合",
            path.display()
        )
    });
    let invocation = &invocation[..invocation_end];

    CommandSurfaces {
        shared: parse_command_section(invocation, "shared"),
        desktop_only: parse_command_section(invocation, "desktop_only"),
        mobile_only: parse_command_section(invocation, "mobile_only"),
    }
}

fn parse_command_section(block: &str, name: &str) -> BTreeSet<String> {
    let needle = format!("{name} = [");
    let start = block
        .find(&needle)
        .unwrap_or_else(|| panic!("命令清单缺少 `{name} = [` 段"))
        + needle.len();
    let rest = &block[start..];
    let end = rest
        .find(']')
        .unwrap_or_else(|| panic!("命令清单 `{name}` 段没有闭合"));
    rest[..end]
        .split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(|entry| {
            // 共用 / 桌面专属命令都在 `commands::…` 树下；移动专属命令住在移动宿主模块里
            // （`src-tauri/src/mobile/**`），允许写成 `crate::mobile::<子模块>::…`
            // （`commands` / `import` / `update_commands` 等；源码扫描同样覆盖整个 `src/mobile`）。
            assert!(
                entry.starts_with("commands::") || entry.starts_with("crate::mobile::"),
                "命令清单 `{name}` 中出现非法条目: {entry}"
            );
            entry.to_string()
        })
        .collect()
}

fn command_name(path: &str) -> String {
    path.rsplit("::")
        .next()
        .expect("命令路径至少包含一段")
        .to_string()
}

#[test]
fn mobile_command_surface_is_subset_of_desktop_surface() {
    let surfaces = parse_command_surfaces();
    assert!(!surfaces.shared.is_empty(), "共用命令清单不应为空");
    assert!(
        !surfaces.desktop_only.is_empty(),
        "桌面专属命令清单不应为空"
    );

    let desktop = surfaces.desktop();
    let mobile = surfaces.mobile();
    let total = surfaces.shared.len() + surfaces.desktop_only.len() + surfaces.mobile_only.len();
    assert_eq!(
        desktop.len(),
        total,
        "桌面命令清单存在重复注册（shared/desktop_only/mobile_only 有交集）"
    );
    assert!(
        mobile.is_subset(&desktop),
        "移动命令集合不是桌面命令集合的子集；差集: {:?}",
        mobile.difference(&desktop).collect::<Vec<_>>()
    );
    assert_eq!(
        mobile.len(),
        surfaces.shared.len() + surfaces.mobile_only.len(),
        "移动命令集合大小与 shared + mobile_only 不一致"
    );

    eprintln!(
        "命令面统计: shared={} desktop_only={} mobile_only={} desktop_total={} mobile_total={}",
        surfaces.shared.len(),
        surfaces.desktop_only.len(),
        surfaces.mobile_only.len(),
        desktop.len(),
        mobile.len()
    );
}

#[test]
fn desktop_command_surface_matches_committed_bindings() {
    let path = workspace_root().join("src/platform/tauri/bindings.ts");
    if !path.exists() {
        eprintln!("跳过桌面 bindings 对比: {} 不存在", path.display());
        return;
    }
    let surfaces = parse_command_surfaces();
    let expected: BTreeSet<String> = surfaces
        .desktop()
        .iter()
        .map(|path| command_name(path))
        .collect();
    let actual = parse_bindings_command_names(&read_file(&path), "bindings.ts");

    assert_eq!(
        actual, expected,
        "桌面命令全集与 src/platform/tauri/bindings.ts 不一致（桌面命令面必须保持不变）"
    );
}

#[test]
fn mobile_commands_have_no_desktop_capability_guards() {
    let surfaces = parse_command_surfaces();
    let index = scan_command_functions();
    let mobile = surfaces.mobile();
    let offenders: Vec<String> = mobile
        .iter()
        .filter_map(|path| {
            let name = command_name(path);
            let function = index.get(&name)?;
            let has_guard = function.body.contains("require_host_capability");
            has_guard.then(|| {
                format!(
                    "{path}（{}）使用了 require_host_capability 守卫",
                    function.file.display()
                )
            })
        })
        .collect();

    let missing: Vec<&String> = mobile
        .iter()
        .filter(|path| !index.contains_key(&command_name(path)))
        .collect();
    assert!(
        missing.is_empty(),
        "以下移动命令在 src-tauri/src/commands 或 src-tauri/src/mobile 下找不到源码定义: {missing:?}"
    );
    assert!(
        offenders.is_empty(),
        "移动命令不允许使用桌面宿主能力守卫:\n{}",
        offenders.join("\n")
    );
}

#[test]
fn mobile_bindings_match_mobile_surface_when_present() {
    let path = workspace_root().join("src/platform/tauri/bindings.mobile.ts");
    if !path.exists() {
        eprintln!(
            "跳过移动 bindings 对比: {} 尚未生成；\
             请先在主会话运行 `cargo run --manifest-path src-tauri/Cargo.toml \
             --features bindings-export --bin export-bindings -- --mobile`",
            path.display()
        );
        return;
    }
    let surfaces = parse_command_surfaces();
    let expected: BTreeSet<String> = surfaces
        .mobile()
        .iter()
        .map(|path| command_name(path))
        .collect();
    let actual = parse_bindings_command_names(&read_file(&path), "bindings.mobile.ts");

    assert_eq!(
        actual, expected,
        "bindings.mobile.ts 的命令集合与 mobile_builder 不一致"
    );
}

struct SourceFunction {
    file: PathBuf,
    body: String,
}

fn scan_command_functions() -> BTreeMap<String, SourceFunction> {
    let mut index = BTreeMap::new();
    let mut pending = vec![
        src_tauri_dir().join("src/commands"),
        // 移动专属命令住在移动宿主模块里（`src-tauri/src/mobile/commands.rs`）。
        src_tauri_dir().join("src/mobile"),
    ];
    while let Some(directory) = pending.pop() {
        for entry in std::fs::read_dir(&directory)
            .unwrap_or_else(|error| panic!("读取 {} 失败: {error}", directory.display()))
        {
            let path = entry.expect("读取命令源码目录项").path();
            if path.is_dir() {
                pending.push(path);
            } else if path.extension().is_some_and(|extension| extension == "rs") {
                let source = read_file(&path);
                for (name, body) in command_functions_in_source(&source) {
                    index.entry(name).or_insert(SourceFunction {
                        file: path.clone(),
                        body,
                    });
                }
            }
        }
    }
    index
}

fn command_functions_in_source(source: &str) -> Vec<(String, String)> {
    let mut functions = Vec::new();
    let mut cursor = 0;
    while let Some(relative) = source[cursor..].find("fn ") {
        let fn_start = cursor + relative;
        let name_start = fn_start + "fn ".len();
        let name: String = source[name_start..]
            .chars()
            .take_while(|character| character.is_ascii_alphanumeric() || *character == '_')
            .collect();
        cursor = name_start + name.len().max(1);
        if name.is_empty() {
            continue;
        }
        // 只收 `#[tauri::command...]` 标注的函数；属性可能隔着 `#[specta::specta]`。
        let declaration_start = source[..fn_start]
            .rfind("#[tauri::command")
            .map(|index| index)
            .unwrap_or(0);
        let between = &source[declaration_start..fn_start];
        if !between.starts_with("#[tauri::command") || between.matches("fn ").count() > 0 {
            continue;
        }
        let Some(body_start) = source[fn_start..].find('{').map(|offset| fn_start + offset) else {
            continue;
        };
        let Some(body_end) = matching_brace_end(source, body_start) else {
            continue;
        };
        functions.push((name, source[body_start..=body_end].to_string()));
    }
    functions
}

/// 从 `open` 处的 `{` 开始做花括号配对，跳过注释与字符串。
fn matching_brace_end(source: &str, open: usize) -> Option<usize> {
    let bytes = source.as_bytes();
    let mut depth = 0usize;
    let mut index = open;
    while index < bytes.len() {
        match bytes[index] {
            b'/' if bytes.get(index + 1) == Some(&b'/') => {
                index += 2;
                while index < bytes.len() && bytes[index] != b'\n' {
                    index += 1;
                }
            }
            b'/' if bytes.get(index + 1) == Some(&b'*') => {
                index += 2;
                let mut block_depth = 1usize;
                while index < bytes.len() && block_depth > 0 {
                    if bytes[index] == b'/' && bytes.get(index + 1) == Some(&b'*') {
                        block_depth += 1;
                        index += 2;
                    } else if bytes[index] == b'*' && bytes.get(index + 1) == Some(&b'/') {
                        block_depth -= 1;
                        index += 2;
                    } else {
                        index += 1;
                    }
                }
            }
            b'r' if is_raw_string_start(bytes, index) => {
                let (mut cursor, hashes) = raw_string_prefix(bytes, index);
                while cursor < bytes.len() {
                    if bytes[cursor] == b'"' && raw_string_closes(bytes, cursor + 1, hashes) {
                        cursor += 1 + hashes;
                        break;
                    }
                    cursor += 1;
                }
                index = cursor;
            }
            b'"' => {
                index += 1;
                while index < bytes.len() {
                    match bytes[index] {
                        b'\\' => index += 2,
                        b'"' => {
                            index += 1;
                            break;
                        }
                        _ => index += 1,
                    }
                }
            }
            b'{' => {
                depth += 1;
                index += 1;
            }
            b'}' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return Some(index);
                }
                index += 1;
            }
            _ => index += 1,
        }
    }
    None
}

fn is_raw_string_start(bytes: &[u8], index: usize) -> bool {
    if index > 0 {
        let previous = bytes[index - 1];
        if previous.is_ascii_alphanumeric() || previous == b'_' {
            return false;
        }
    }
    let mut cursor = index + 1;
    while bytes.get(cursor) == Some(&b'#') {
        cursor += 1;
    }
    bytes.get(cursor) == Some(&b'"')
}

fn raw_string_prefix(bytes: &[u8], index: usize) -> (usize, usize) {
    let mut cursor = index + 1;
    let mut hashes = 0;
    while bytes.get(cursor) == Some(&b'#') {
        hashes += 1;
        cursor += 1;
    }
    // 跳过起始引号。
    (cursor + 1, hashes)
}

fn raw_string_closes(bytes: &[u8], index: usize, hashes: usize) -> bool {
    (0..hashes).all(|offset| bytes.get(index + offset) == Some(&b'#'))
}

fn parse_bindings_command_names(source: &str, label: &str) -> BTreeSet<String> {
    let marker = "export const commands = {";
    let start = source
        .find(marker)
        .unwrap_or_else(|| panic!("{label} 缺少 `{marker}`"))
        + marker.len();
    let end = matching_brace_end(source, start - 1)
        .unwrap_or_else(|| panic!("{label} 的 commands 对象没有闭合"));
    let block = &source[start..end];

    let mut names = BTreeSet::new();
    let bytes = block.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] != b'\'' {
            index += 1;
            continue;
        }
        let value_start = index + 1;
        let Some(relative_end) = block[value_start..].find('\'') else {
            break;
        };
        let value = &block[value_start..value_start + relative_end];
        if !value.is_empty()
            && value
                .chars()
                .all(|character| character.is_ascii_alphanumeric() || character == '_')
        {
            names.insert(value.to_string());
        }
        index = value_start + relative_end + 1;
    }
    names
}
