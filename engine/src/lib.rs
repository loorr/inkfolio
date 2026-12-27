//! Quokkadown 排版引擎：把 Typst 编译器包成一个只在内存里工作的 WebAssembly 模块。
//!
//! 没有文件系统、没有网络、没有时钟：输入全部由宿主（TypeScript）交进来，
//! 因此同样的输入总会得到同样的 PDF。

use std::collections::HashMap;

use typst::diag::{FileError, FileResult, Severity, SourceDiagnostic};
use typst::foundations::{Bytes, Datetime, Duration, Smart};
use typst::layout::PageRanges;
use typst::syntax::{FileId, RootedPath, Source, VirtualPath, VirtualRoot};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World, WorldExt};
use typst_layout::PagedDocument;
use wasm_bindgen::prelude::*;

struct MemWorld {
    library: LazyHash<Library>,
    book: LazyHash<FontBook>,
    fonts: Vec<Font>,
    files: HashMap<FileId, Bytes>,
    main: Source,
}

fn file_id(path: &str) -> FileId {
    let vpath = VirtualPath::new(path).unwrap_or_else(|_| VirtualPath::new("/invalid").unwrap());
    RootedPath::new(VirtualRoot::Project, vpath).intern()
}

impl World for MemWorld {
    fn library(&self) -> &LazyHash<Library> {
        &self.library
    }
    fn book(&self) -> &LazyHash<FontBook> {
        &self.book
    }
    fn main(&self) -> FileId {
        self.main.id()
    }
    fn source(&self, id: FileId) -> FileResult<Source> {
        if id == self.main.id() {
            return Ok(self.main.clone());
        }
        let bytes = self.file(id)?;
        let text = std::str::from_utf8(&bytes).map_err(|_| FileError::InvalidUtf8)?;
        Ok(Source::new(id, text.into()))
    }
    fn file(&self, id: FileId) -> FileResult<Bytes> {
        self.files
            .get(&id)
            .cloned()
            .ok_or_else(|| FileError::Other(Some("文件没有交给引擎".into())))
    }
    fn font(&self, index: usize) -> Option<Font> {
        self.fonts.get(index).cloned()
    }
    fn today(&self, _: Option<Duration>) -> Option<Datetime> {
        None
    }
}

#[wasm_bindgen]
pub struct Engine {
    world: MemWorld,
}

#[wasm_bindgen]
pub struct Output {
    pdf: Vec<u8>,
    #[wasm_bindgen(readonly)]
    pub ok: bool,
    #[wasm_bindgen(readonly)]
    pub pages: usize,
    diagnostics: String,
}

#[wasm_bindgen]
impl Output {
    /// 取走 PDF 字节。只能取一次，避免在内存里留两份。
    pub fn take_pdf(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.pdf)
    }
    /// `[{severity, message, hints, start, end}]`，位置是主文件里的 UTF-16 偏移。
    #[wasm_bindgen(getter)]
    pub fn diagnostics(&self) -> String {
        self.diagnostics.clone()
    }
}

impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Engine {
            world: MemWorld {
                library: LazyHash::new(Library::default()),
                book: LazyHash::new(FontBook::new()),
                fonts: Vec::new(),
                files: HashMap::new(),
                main: Source::new(file_id("/main.typ"), String::new()),
            },
        }
    }

    /// 加入一个字体文件，返回其中的字体数量；0 表示无法识别。
    pub fn add_font(&mut self, data: Vec<u8>) -> usize {
        let fonts: Vec<Font> = Font::iter(Bytes::new(data)).collect();
        let n = fonts.len();
        self.world.fonts.extend(fonts);
        self.world.book = LazyHash::new(FontBook::from_fonts(self.world.fonts.iter()));
        n
    }

    pub fn font_families(&self) -> Vec<String> {
        self.world.book.families().map(|(name, _)| name.to_string()).collect()
    }

    pub fn set_file(&mut self, path: &str, data: Vec<u8>) {
        self.world.files.insert(file_id(path), Bytes::new(data));
    }

    pub fn clear_files(&mut self) {
        self.world.files.clear();
    }

    /// 逐个检查片段能否编译。返回 `[[序号, 错误说明], …]`，只列出失败的。
    ///
    /// 先整批编译；出错时按错误位置剔除出错的片段再试，这样一千个正确的公式
    /// 只需要一次编译。
    pub fn check(&mut self, prelude: &str, items: Vec<String>) -> String {
        let mut bad: Vec<(usize, String)> = Vec::new();
        let mut alive: Vec<usize> = (0..items.len()).collect();
        while !alive.is_empty() {
            let mut text = String::from(prelude);
            let mut starts = Vec::with_capacity(alive.len());
            for &i in &alive {
                starts.push(text.len());
                text.push_str(&items[i]);
                text.push_str("\n\n");
            }
            self.world.main = Source::new(file_id("/check.typ"), text);
            let result = typst::compile::<PagedDocument>(&self.world).output;
            let Err(errors) = result else { break };
            let mut hit = Vec::new();
            for error in errors.iter() {
                if let Some(range) = self.locate(error) {
                    let k = starts.partition_point(|&s| s <= range.start);
                    if k > 0 && !hit.iter().any(|&(p, _)| p == k - 1) {
                        hit.push((k - 1, error.message.to_string()));
                    }
                }
            }
            if hit.is_empty() {
                // 错误没有位置：退回逐个检查。
                if alive.len() == 1 {
                    bad.push((alive[0], errors[0].message.to_string()));
                    break;
                }
                for &i in &alive {
                    let src = format!("{prelude}{}", items[i]);
                    self.world.main = Source::new(file_id("/check.typ"), src);
                    if let Err(e) = typst::compile::<PagedDocument>(&self.world).output {
                        bad.push((i, e[0].message.to_string()));
                    }
                }
                break;
            }
            hit.sort_by_key(|h| std::cmp::Reverse(h.0));
            for (pos, message) in hit {
                bad.push((alive.remove(pos), message));
            }
        }
        comemo_evict();
        serde_json::to_string(&bad).unwrap_or_else(|_| "[]".into())
    }

    /// 编译主文件并导出 PDF。`pages` 为空表示全部，否则形如 `1-3,5`。
    pub fn compile(&mut self, main: String, pages: &str, tagged: bool) -> Output {
        self.world.main = Source::new(file_id("/main.typ"), main);
        let warned = typst::compile::<PagedDocument>(&self.world);
        let mut diags: Vec<SourceDiagnostic> = warned.warnings.to_vec();
        let mut out = Output { pdf: Vec::new(), ok: false, pages: 0, diagnostics: String::new() };
        match warned.output {
            Ok(document) => {
                out.pages = document.pages().len();
                let options = typst_pdf::PdfOptions {
                    ident: Smart::Auto,
                    creator: Smart::Custom(Some("Quokkadown".into())),
                    timestamp: None,
                    page_ranges: parse_ranges(pages),
                    standards: Default::default(),
                    tagged,
                    pretty: false,
                };
                match typst_pdf::pdf(&document, &options) {
                    Ok(pdf) => {
                        out.pdf = pdf;
                        out.ok = true;
                    }
                    Err(errors) => diags.extend(errors),
                }
            }
            Err(errors) => diags.extend(errors),
        }
        out.diagnostics = self.report(&diags);
        comemo_evict();
        out
    }
}

/// 旧的缓存留两轮，兼顾“改一个边距再预览”的速度和内存占用。
fn comemo_evict() {
    typst::comemo::evict(2);
}

fn parse_ranges(text: &str) -> Option<PageRanges> {
    use std::num::NonZeroUsize;
    let mut ranges = Vec::new();
    for part in text.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        let (a, b) = part.split_once('-').unwrap_or((part, part));
        let from = a.trim().parse::<NonZeroUsize>().ok();
        let to = b.trim().parse::<NonZeroUsize>().ok();
        ranges.push(from..=to);
    }
    (!ranges.is_empty()).then(|| PageRanges::new(ranges))
}

impl Engine {
    fn locate(&self, diag: &SourceDiagnostic) -> Option<std::ops::Range<usize>> {
        let main = self.world.main.id();
        if diag.span.id() == Some(main) {
            return self.world.range(diag.span);
        }
        diag.trace
            .iter()
            .find(|t| t.span.id() == Some(main))
            .and_then(|t| self.world.range(t.span))
    }

    fn report(&self, diags: &[SourceDiagnostic]) -> String {
        let text = self.world.main.text();
        let utf16 = |byte: usize| {
            let mut end = byte.min(text.len());
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            text[..end].encode_utf16().count()
        };
        let list: Vec<serde_json::Value> = diags
            .iter()
            .map(|d| {
                let range = self.locate(d);
                serde_json::json!({
                    "severity": if d.severity == Severity::Error { "error" } else { "warning" },
                    "message": d.message.as_str(),
                    "hints": d.hints.iter().map(|h| h.v.to_string()).collect::<Vec<_>>(),
                    "start": range.as_ref().map(|r| utf16(r.start)),
                    "end": range.as_ref().map(|r| utf16(r.end)),
                })
            })
            .collect();
        serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
    }
}
