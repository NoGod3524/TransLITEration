import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, renameSync, rmSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
const require = createRequire(import.meta.url);

/** 复用已锁定的 Kokoro ONNX 版本；所有浏览器推理端口及 Tensor 使用同一 ABI，静态 glue 单独打包。 */
export function sharedOnnxBuildPlugin(cpuOnly = false) {
    const transformers = createRequire(require.resolve('@huggingface/transformers-kokoro'));
    const ort = transformers.resolve('onnxruntime-web/webgpu');
    const ortRequire = createRequire(ort);
    const common = ortRequire.resolve('onnxruntime-common');
    return {
        name: 'fluentread-shared-onnx',
        enforce: 'pre' as const,
        resolveId(source: string) {
            if (source === 'onnxruntime-web' || source === 'onnxruntime-web/webgpu') {
                return resolve(dirname(ort), cpuOnly ? 'ort.wasm.min.mjs' : 'ort.webgpu.min.mjs');
            }
            if (source === 'onnxruntime-common') {
                return resolve(dirname(common), '../esm/index.js');
            }
            return null;
        },
    };
}

export function sharedOnnxDist(): string {
    const transformers = createRequire(require.resolve('@huggingface/transformers-kokoro'));
    return dirname(transformers.resolve('onnxruntime-web/webgpu'));
}

/** 释放包只包含与现有 ONNX JavaScript 同一版本、接口一致且更小的 CPU WASM。 */
export function packageOptimizedOnnxWasm(project: string, sourcePath: string): string {
    const source = readFileSync(sourcePath);
    const binaryen = dirname(require.resolve('binaryen'));
    const version = JSON.parse(readFileSync(resolve(binaryen, 'package.json'), 'utf8')).version as string;
    const args = ['--all-features', '-Oz'];
    const key = createHash('sha256').update(source).update(JSON.stringify([version, args])).digest('hex');
    const directory = resolve(project, '.wxt/packaged-wasm');
    const target = resolve(directory, `onnx-cpu-${key}.wasm`);
    mkdirSync(directory, {recursive: true});

    const abi = (bytes: Uint8Array<ArrayBuffer>): string => {
        const module = new WebAssembly.Module(bytes);
        return JSON.stringify([
            WebAssembly.Module.imports(module).map(entry => JSON.stringify(entry)).sort(),
            WebAssembly.Module.exports(module).map(entry => JSON.stringify(entry)).sort(),
        ]);
    };
    const sourceAbi = abi(source);
    const verify = (path: string) => {
        const output = readFileSync(path);
        if (output.length >= source.length || abi(output) !== sourceAbi) {
            throw new Error('Optimized ONNX runtime must be smaller and retain its WebAssembly interface');
        }
    };
    if (existsSync(target)) {
        verify(target);
        return target;
    }

    const temporary = resolve(directory, `onnx-${randomUUID()}.wasm`);
    try {
        execFileSync(process.execPath, [resolve(binaryen, 'bin/wasm-opt'), sourcePath, ...args, '-o', temporary], {stdio: 'inherit'});
        verify(temporary);
        renameSync(temporary, target);
        return target;
    } finally {
        rmSync(temporary, {force: true});
    }
}
