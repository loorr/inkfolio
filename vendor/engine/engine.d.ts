/* tslint:disable */
/* eslint-disable */

export class Engine {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * 加入一个字体文件，返回其中的字体数量；0 表示无法识别。
     */
    add_font(data: Uint8Array | number[]): number;
    /**
     * 逐个检查片段能否编译。返回 `[[序号, 错误说明], …]`，只列出失败的。
     *
     * 先整批编译；出错时按错误位置剔除出错的片段再试，这样一千个正确的公式
     * 只需要一次编译。
     */
    check(prelude: string, items: string[]): string;
    clear_files(): void;
    /**
     * 编译主文件并导出 PDF。`pages` 为空表示全部，否则形如 `1-3,5`。
     */
    compile(main: string, pages: string, tagged: boolean): Output;
    font_families(): string[];
    constructor();
    set_file(path: string, data: Uint8Array | number[]): void;
}

export class Output {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * 取走 PDF 字节。只能取一次，避免在内存里留两份。
     */
    take_pdf(): Uint8Array;
    readonly ok: boolean;
    readonly pages: number;
    /**
     * `[{severity, message, hints, start, end}]`，位置是主文件里的 UTF-16 偏移。
     */
    readonly diagnostics: string;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_engine_free: (a: number, b: number) => void;
    readonly __wbg_get_output_ok: (a: number) => number;
    readonly __wbg_get_output_pages: (a: number) => number;
    readonly __wbg_output_free: (a: number, b: number) => void;
    readonly engine_add_font: (a: number, b: number, c: number) => number;
    readonly engine_check: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly engine_clear_files: (a: number) => void;
    readonly engine_compile: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly engine_font_families: (a: number) => [number, number];
    readonly engine_new: () => number;
    readonly engine_set_file: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly output_diagnostics: (a: number) => [number, number];
    readonly output_take_pdf: (a: number) => [number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_alloc: () => number;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
