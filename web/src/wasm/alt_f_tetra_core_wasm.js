let wasm;

const cachedTextDecoder = (typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }) : { decode: () => { throw Error('TextDecoder not available') } } );

if (typeof TextDecoder !== 'undefined') { cachedTextDecoder.decode(); };

let cachedUint8ArrayMemory0 = null;

function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let WASM_VECTOR_LEN = 0;

const cachedTextEncoder = (typeof TextEncoder !== 'undefined' ? new TextEncoder('utf-8') : { encode: () => { throw Error('TextEncoder not available') } } );

const encodeString = (typeof cachedTextEncoder.encodeInto === 'function'
    ? function (arg, view) {
    return cachedTextEncoder.encodeInto(arg, view);
}
    : function (arg, view) {
    const buf = cachedTextEncoder.encode(arg);
    view.set(buf);
    return {
        read: arg.length,
        written: buf.length
    };
});

function passStringToWasm0(arg, malloc, realloc) {

    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }

    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = encodeString(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_export_0.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}
/**
 * @param {string} ruleset_json
 * @returns {string}
 */
export function hash_ruleset(ruleset_json) {
    let deferred3_0;
    let deferred3_1;
    try {
        const ptr0 = passStringToWasm0(ruleset_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.hash_ruleset(ptr0, len0);
        var ptr2 = ret[0];
        var len2 = ret[1];
        if (ret[3]) {
            ptr2 = 0; len2 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred3_0 = ptr2;
        deferred3_1 = len2;
        return getStringFromWasm0(ptr2, len2);
    } finally {
        wasm.__wbindgen_free(deferred3_0, deferred3_1, 1);
    }
}

/**
 * Uncharted Expanse: Synthesizes a quality-gated, auto-calibrated infinite Frontier World.
 * @param {string} base_ruleset_json
 * @param {string} seed_hex
 * @param {number} epoch
 * @param {string} dna_bias_json
 * @param {string} recent_fingerprints_json
 * @returns {string}
 */
export function generate_frontier_world_json(base_ruleset_json, seed_hex, epoch, dna_bias_json, recent_fingerprints_json) {
    let deferred6_0;
    let deferred6_1;
    try {
        const ptr0 = passStringToWasm0(base_ruleset_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passStringToWasm0(seed_hex, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        const ptr2 = passStringToWasm0(dna_bias_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len2 = WASM_VECTOR_LEN;
        const ptr3 = passStringToWasm0(recent_fingerprints_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len3 = WASM_VECTOR_LEN;
        const ret = wasm.generate_frontier_world_json(ptr0, len0, ptr1, len1, epoch, ptr2, len2, ptr3, len3);
        var ptr5 = ret[0];
        var len5 = ret[1];
        if (ret[3]) {
            ptr5 = 0; len5 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred6_0 = ptr5;
        deferred6_1 = len5;
        return getStringFromWasm0(ptr5, len5);
    } finally {
        wasm.__wbindgen_free(deferred6_0, deferred6_1, 1);
    }
}

let cachedUint32ArrayMemory0 = null;

function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

function passArray32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getUint32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}
/**
 * Rust/WASM 64-Dim Trained Spatial NNUE + Zero-Proxy Bitboard BFS & DAG/MCTS Futures Search.
 * Runs 20x-50x faster than JS with zero proxy reward hacking and real self-play trained weights!
 * @param {Uint32Array} bitboard_rows
 * @param {number} width
 * @param {number} height
 * @param {Uint32Array} visible_queue
 * @param {number} hold_piece
 * @param {number} b2b
 * @param {number} combo
 * @param {number} pending_garbage
 * @param {number} pieces_locked
 * @param {string} ruleset_json
 * @param {string} config_json
 * @returns {string}
 */
export function wasm_neural_futures_search_json(bitboard_rows, width, height, visible_queue, hold_piece, b2b, combo, pending_garbage, pieces_locked, ruleset_json, config_json) {
    let deferred6_0;
    let deferred6_1;
    try {
        const ptr0 = passArray32ToWasm0(bitboard_rows, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArray32ToWasm0(visible_queue, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ptr2 = passStringToWasm0(ruleset_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len2 = WASM_VECTOR_LEN;
        const ptr3 = passStringToWasm0(config_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len3 = WASM_VECTOR_LEN;
        const ret = wasm.wasm_neural_futures_search_json(ptr0, len0, width, height, ptr1, len1, hold_piece, b2b, combo, pending_garbage, pieces_locked, ptr2, len2, ptr3, len3);
        var ptr5 = ret[0];
        var len5 = ret[1];
        if (ret[3]) {
            ptr5 = 0; len5 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred6_0 = ptr5;
        deferred6_1 = len5;
        return getStringFromWasm0(ptr5, len5);
    } finally {
        wasm.__wbindgen_free(deferred6_0, deferred6_1, 1);
    }
}

/**
 * @param {string} ruleset_json
 * @returns {string}
 */
export function validate_ruleset(ruleset_json) {
    let deferred3_0;
    let deferred3_1;
    try {
        const ptr0 = passStringToWasm0(ruleset_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.validate_ruleset(ptr0, len0);
        var ptr2 = ret[0];
        var len2 = ret[1];
        if (ret[3]) {
            ptr2 = 0; len2 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred3_0 = ptr2;
        deferred3_1 = len2;
        return getStringFromWasm0(ptr2, len2);
    } finally {
        wasm.__wbindgen_free(deferred3_0, deferred3_1, 1);
    }
}

/**
 * 7σ Phase B: Resolves a delta-patched `MatchSpec` against a base ruleset JSON.
 * @param {string} base_ruleset_json
 * @param {string} match_spec_json
 * @returns {string}
 */
export function resolve_match_spec_json(base_ruleset_json, match_spec_json) {
    let deferred4_0;
    let deferred4_1;
    try {
        const ptr0 = passStringToWasm0(base_ruleset_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passStringToWasm0(match_spec_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.resolve_match_spec_json(ptr0, len0, ptr1, len1);
        var ptr3 = ret[0];
        var len3 = ret[1];
        if (ret[3]) {
            ptr3 = 0; len3 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred4_0 = ptr3;
        deferred4_1 = len3;
        return getStringFromWasm0(ptr3, len3);
    } finally {
        wasm.__wbindgen_free(deferred4_0, deferred4_1, 1);
    }
}

/**
 * @param {string} replay_json
 * @returns {string}
 */
export function verify_replay(replay_json) {
    let deferred3_0;
    let deferred3_1;
    try {
        const ptr0 = passStringToWasm0(replay_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.verify_replay(ptr0, len0);
        var ptr2 = ret[0];
        var len2 = ret[1];
        if (ret[3]) {
            ptr2 = 0; len2 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred3_0 = ptr2;
        deferred3_1 = len2;
        return getStringFromWasm0(ptr2, len2);
    } finally {
        wasm.__wbindgen_free(deferred3_0, deferred3_1, 1);
    }
}

let cachedUint16ArrayMemory0 = null;

function getUint16ArrayMemory0() {
    if (cachedUint16ArrayMemory0 === null || cachedUint16ArrayMemory0.byteLength === 0) {
        cachedUint16ArrayMemory0 = new Uint16Array(wasm.memory.buffer);
    }
    return cachedUint16ArrayMemory0;
}

function passArray16ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 2, 2) >>> 0;
    getUint16ArrayMemory0().set(arg, ptr / 2);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}
/**
 * @param {string} ruleset_json
 * @param {string} seed_hex
 * @param {string} pubkey
 * @param {Uint16Array} inputs_u16
 * @param {string} final_state_hash
 * @param {string} scenario_json
 * @returns {string}
 */
export function encode_single_player_replay(ruleset_json, seed_hex, pubkey, inputs_u16, final_state_hash, scenario_json) {
    let deferred8_0;
    let deferred8_1;
    try {
        const ptr0 = passStringToWasm0(ruleset_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passStringToWasm0(seed_hex, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        const ptr2 = passStringToWasm0(pubkey, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len2 = WASM_VECTOR_LEN;
        const ptr3 = passArray16ToWasm0(inputs_u16, wasm.__wbindgen_malloc);
        const len3 = WASM_VECTOR_LEN;
        const ptr4 = passStringToWasm0(final_state_hash, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len4 = WASM_VECTOR_LEN;
        const ptr5 = passStringToWasm0(scenario_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len5 = WASM_VECTOR_LEN;
        const ret = wasm.encode_single_player_replay(ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3, ptr4, len4, ptr5, len5);
        var ptr7 = ret[0];
        var len7 = ret[1];
        if (ret[3]) {
            ptr7 = 0; len7 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred8_0 = ptr7;
        deferred8_1 = len7;
        return getStringFromWasm0(ptr7, len7);
    } finally {
        wasm.__wbindgen_free(deferred8_0, deferred8_1, 1);
    }
}

/**
 * 7σ Engine #4: Inverse-Problem Constraint Puzzle Synthesizer in WASM.
 * @param {string} ruleset_json
 * @param {string} spec_json
 * @returns {string}
 */
export function synthesize_puzzle_json(ruleset_json, spec_json) {
    let deferred4_0;
    let deferred4_1;
    try {
        const ptr0 = passStringToWasm0(ruleset_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passStringToWasm0(spec_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.synthesize_puzzle_json(ptr0, len0, ptr1, len1);
        var ptr3 = ret[0];
        var len3 = ret[1];
        if (ret[3]) {
            ptr3 = 0; len3 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred4_0 = ptr3;
        deferred4_1 = len3;
        return getStringFromWasm0(ptr3, len3);
    } finally {
        wasm.__wbindgen_free(deferred4_0, deferred4_1, 1);
    }
}

/**
 * 7σ Gameplay #6: Darwinian Memetic Ruleset Evolution (deterministic crossover + mutation).
 * @param {string} parent_a_json
 * @param {string} parent_b_json
 * @param {number} generation
 * @param {bigint} mutation_seed
 * @param {number} mutation_rate_pct
 * @returns {string}
 */
export function breed_rulesets_json(parent_a_json, parent_b_json, generation, mutation_seed, mutation_rate_pct) {
    let deferred4_0;
    let deferred4_1;
    try {
        const ptr0 = passStringToWasm0(parent_a_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passStringToWasm0(parent_b_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.breed_rulesets_json(ptr0, len0, ptr1, len1, generation, mutation_seed, mutation_rate_pct);
        var ptr3 = ret[0];
        var len3 = ret[1];
        if (ret[3]) {
            ptr3 = 0; len3 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred4_0 = ptr3;
        deferred4_1 = len3;
        return getStringFromWasm0(ptr3, len3);
    } finally {
        wasm.__wbindgen_free(deferred4_0, deferred4_1, 1);
    }
}

/**
 * 7σ Engine #1: Generate a deterministic ZK-VM-ready Execution Receipt from a replay.
 * @param {string} replay_json
 * @param {bigint} checkpoint_interval
 * @returns {string}
 */
export function prove_replay_zk_json(replay_json, checkpoint_interval) {
    let deferred3_0;
    let deferred3_1;
    try {
        const ptr0 = passStringToWasm0(replay_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.prove_replay_zk_json(ptr0, len0, checkpoint_interval);
        var ptr2 = ret[0];
        var len2 = ret[1];
        if (ret[3]) {
            ptr2 = 0; len2 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred3_0 = ptr2;
        deferred3_1 = len2;
        return getStringFromWasm0(ptr2, len2);
    } finally {
        wasm.__wbindgen_free(deferred3_0, deferred3_1, 1);
    }
}

/**
 * 7σ Engine #1: Verify a ZK Execution Receipt in O(checkpoints) without raw inputs.
 * @param {string} receipt_json
 * @returns {boolean}
 */
export function verify_zk_receipt_json(receipt_json) {
    const ptr0 = passStringToWasm0(receipt_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.verify_zk_receipt_json(ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return ret[0] !== 0;
}

function getArrayU16FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint16ArrayMemory0().subarray(ptr / 2, ptr / 2 + len);
}

const WasmGameFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmgame_free(ptr >>> 0, 1));

export class WasmGame {

    static __wrap(ptr) {
        ptr = ptr >>> 0;
        const obj = Object.create(WasmGame.prototype);
        obj.__wbg_ptr = ptr;
        WasmGameFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }

    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmGameFinalization.unregister(this);
        return ptr;
    }

    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmgame_free(ptr, 0);
    }
    /**
     * @returns {string}
     */
    state_hash() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.wasmgame_state_hash(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * 7σ Gameplay #1: Starts a Chrono-Fork branch from the current state (costs 1 Chrono Charge).
     * @returns {boolean}
     */
    chrono_fork() {
        const ret = wasm.wasmgame_chrono_fork(this.__wbg_ptr);
        return ret !== 0;
    }
    clear_board() {
        wasm.wasmgame_clear_board(this.__wbg_ptr);
    }
    /**
     * @returns {string}
     */
    ruleset_hash() {
        let deferred2_0;
        let deferred2_1;
        try {
            const ret = wasm.wasmgame_ruleset_hash(this.__wbg_ptr);
            var ptr1 = ret[0];
            var len1 = ret[1];
            if (ret[3]) {
                ptr1 = 0; len1 = 0;
                throw takeFromExternrefTable0(ret[2]);
            }
            deferred2_0 = ptr1;
            deferred2_1 = len1;
            return getStringFromWasm0(ptr1, len1);
        } finally {
            wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
        }
    }
    /**
     * 7σ Engine #2: Export DAG multiverse metadata as JSON.
     * @returns {string}
     */
    dag_meta_json() {
        let deferred2_0;
        let deferred2_1;
        try {
            const ret = wasm.wasmgame_dag_meta_json(this.__wbg_ptr);
            var ptr1 = ret[0];
            var len1 = ret[1];
            if (ret[3]) {
                ptr1 = 0; len1 = 0;
                throw takeFromExternrefTable0(ret[2]);
            }
            deferred2_0 = ptr1;
            deferred2_1 = len1;
            return getStringFromWasm0(ptr1, len1);
        } finally {
            wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
        }
    }
    /**
     * @param {number} lines
     * @returns {string}
     */
    queue_garbage(lines) {
        let deferred2_0;
        let deferred2_1;
        try {
            const ret = wasm.wasmgame_queue_garbage(this.__wbg_ptr, lines);
            var ptr1 = ret[0];
            var len1 = ret[1];
            if (ret[3]) {
                ptr1 = 0; len1 = 0;
                throw takeFromExternrefTable0(ret[2]);
            }
            deferred2_0 = ptr1;
            deferred2_1 = len1;
            return getStringFromWasm0(ptr1, len1);
        } finally {
            wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
        }
    }
    /**
     * @returns {string}
     */
    snapshot_json() {
        let deferred2_0;
        let deferred2_1;
        try {
            const ret = wasm.wasmgame_snapshot_json(this.__wbg_ptr);
            var ptr1 = ret[0];
            var len1 = ret[1];
            if (ret[3]) {
                ptr1 = 0; len1 = 0;
                throw takeFromExternrefTable0(ret[2]);
            }
            deferred2_0 = ptr1;
            deferred2_1 = len1;
            return getStringFromWasm0(ptr1, len1);
        } finally {
            wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
        }
    }
    /**
     * @returns {number}
     */
    render_bin_ptr() {
        const ret = wasm.wasmgame_render_bin_ptr(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @param {number} x
     * @param {number} y
     * @param {number} val
     */
    set_board_cell(x, y, val) {
        wasm.wasmgame_set_board_cell(this.__wbg_ptr, x, y, val);
    }
    /**
     * @param {string} names_json
     */
    set_queue_json(names_json) {
        const ptr0 = passStringToWasm0(names_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasmgame_set_queue_json(this.__wbg_ptr, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Refreshes internal WASM linear-memory cell buffer and returns length for zero-copy `Uint16Array` views.
     * @returns {number}
     */
    sync_cells_u16() {
        const ret = wasm.wasmgame_sync_cells_u16(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * 7σ Gameplay #7: Toggle Electronic Warfare vs Kinetic attack spending.
     * @returns {boolean}
     */
    toggle_ew_mode() {
        const ret = wasm.wasmgame_toggle_ew_mode(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * 7σ Gameplay #1: Collapses an active Chrono-Fork (`keep_fork == true` switches to forked branch).
     * @param {boolean} keep_fork
     * @returns {boolean}
     */
    chrono_collapse(keep_fork) {
        const ret = wasm.wasmgame_chrono_collapse(this.__wbg_ptr, keep_fork);
        return ret !== 0;
    }
    /**
     * Binary Flat-Buffer Render ABI (zero JSON per frame):
     * Header (16 u16s) + visible cells (`w * h`) + 4-bit connected-mino neighbor masks (`N=1, E=2, S=4, W=8`).
     * @returns {number}
     */
    sync_render_bin() {
        const ret = wasm.wasmgame_sync_render_bin(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * 7σ Gameplay #8: Stamp a cell into the 4×4 Nexus micro-well; returns bonus attack if cleared.
     * @param {number} mx
     * @param {number} my
     * @returns {number}
     */
    nexus_stamp_cell(mx, my) {
        const ret = wasm.wasmgame_nexus_stamp_cell(this.__wbg_ptr, mx, my);
        return ret >>> 0;
    }
    /**
     * @param {number} lines
     * @param {number} hole_col
     * @returns {string}
     */
    queue_garbage_at(lines, hole_col) {
        let deferred2_0;
        let deferred2_1;
        try {
            const ret = wasm.wasmgame_queue_garbage_at(this.__wbg_ptr, lines, hole_col);
            var ptr1 = ret[0];
            var len1 = ret[1];
            if (ret[3]) {
                ptr1 = 0; len1 = 0;
                throw takeFromExternrefTable0(ret[2]);
            }
            deferred2_0 = ptr1;
            deferred2_1 = len1;
            return getStringFromWasm0(ptr1, len1);
        } finally {
            wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
        }
    }
    /**
     * 7σ Gameplay #7: Apply an incoming Electronic Warfare pulse (1=Spoof, 2=Scramble, 3=Trojan).
     * @param {number} mode
     * @param {number} duration_ticks
     */
    receive_ew_pulse(mode, duration_ticks) {
        wasm.wasmgame_receive_ew_pulse(this.__wbg_ptr, mode, duration_ticks);
    }
    /**
     * 7σ Engine #2: O(1) rollback to any cached snapshot at or before `target_tick` in the DAG ring buffer.
     * Returns the restored tick, or -1 if no snapshot exists at/before `target_tick`.
     * @param {bigint} target_tick
     * @returns {bigint}
     */
    rollback_to_tick(target_tick) {
        const ret = wasm.wasmgame_rollback_to_tick(this.__wbg_ptr, target_tick);
        return ret;
    }
    /**
     * @param {string} name
     */
    set_hold_by_name(name) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.wasmgame_set_hold_by_name(this.__wbg_ptr, ptr0, len0);
    }
    /**
     * 7σ Gameplay #5: Buy a priority piece using Piece Economy credits.
     * @param {number} piece_idx
     * @returns {boolean}
     */
    economy_buy_piece(piece_idx) {
        const ret = wasm.wasmgame_economy_buy_piece(this.__wbg_ptr, piece_idx);
        return ret !== 0;
    }
    /**
     * @param {string} ruleset_json
     * @param {string} seed_hex
     * @param {string} scenario_json
     * @returns {WasmGame}
     */
    static new_with_scenario(ruleset_json, seed_hex, scenario_json) {
        const ptr0 = passStringToWasm0(ruleset_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passStringToWasm0(seed_hex, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        const ptr2 = passStringToWasm0(scenario_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len2 = WASM_VECTOR_LEN;
        const ret = wasm.wasmgame_new_with_scenario(ptr0, len0, ptr1, len1, ptr2, len2);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return WasmGame.__wrap(ret[0]);
    }
    /**
     * 7σ Phase B: Apply a deterministic non-movement command from JSON.
     * @param {string} cmd_json
     * @returns {boolean}
     */
    apply_command_json(cmd_json) {
        const ptr0 = passStringToWasm0(cmd_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasmgame_apply_command_json(this.__wbg_ptr, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * 7σ Gameplay #5: Short-sell S/Z flood for +120 credits and 3× T-piece payout in 8 locks.
     * @returns {boolean}
     */
    economy_short_sell() {
        const ret = wasm.wasmgame_economy_short_sell(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * @param {string} name
     */
    set_active_by_name(name) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.wasmgame_set_active_by_name(this.__wbg_ptr, ptr0, len0);
    }
    /**
     * Zero-copy-friendly flat Uint16Array board cells view (avoids JSON encoding 400 cells per frame).
     * @returns {Uint16Array}
     */
    snapshot_cells_u16() {
        const ret = wasm.wasmgame_snapshot_cells_u16(this.__wbg_ptr);
        var v1 = getArrayU16FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 2, 2);
        return v1;
    }
    /**
     * 7σ Phase B: Number of retained warm checkpoints in the StateDag ring.
     * @returns {number}
     */
    warm_checkpoint_count() {
        const ret = wasm.wasmgame_warm_checkpoint_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @param {boolean} enabled
     */
    set_rollback_snapshots(enabled) {
        wasm.wasmgame_set_rollback_snapshots(this.__wbg_ptr, enabled);
    }
    /**
     * 7σ Gameplay #1: Retroactively injects `lines` of garbage `ticks_ago` in the past and re-simulates forward!
     * @param {bigint} ticks_ago
     * @param {number} lines
     * @returns {bigint}
     */
    chrono_retroactive_garbage(ticks_ago, lines) {
        const ret = wasm.wasmgame_chrono_retroactive_garbage(this.__wbg_ptr, ticks_ago, lines);
        return BigInt.asUintN(64, ret);
    }
    /**
     * Full-Physics Rust State-Graph BFS Pathfinder (exact kicks, Möbius seam flips, custom topologies).
     * @param {number} max_nodes
     * @returns {string}
     */
    bfs_reachable_placements_json(max_nodes) {
        let deferred2_0;
        let deferred2_1;
        try {
            const ret = wasm.wasmgame_bfs_reachable_placements_json(this.__wbg_ptr, max_nodes);
            var ptr1 = ret[0];
            var len1 = ret[1];
            if (ret[3]) {
                ptr1 = 0; len1 = 0;
                throw takeFromExternrefTable0(ret[2]);
            }
            deferred2_0 = ptr1;
            deferred2_1 = len1;
            return getStringFromWasm0(ptr1, len1);
        } finally {
            wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
        }
    }
    /**
     * @param {string} ruleset_json
     * @param {string} seed_hex
     */
    constructor(ruleset_json, seed_hex) {
        const ptr0 = passStringToWasm0(ruleset_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passStringToWasm0(seed_hex, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.wasmgame_new(ptr0, len0, ptr1, len1);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0] >>> 0;
        WasmGameFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @param {number} input_bits
     * @returns {string}
     */
    step(input_bits) {
        let deferred2_0;
        let deferred2_1;
        try {
            const ret = wasm.wasmgame_step(this.__wbg_ptr, input_bits);
            var ptr1 = ret[0];
            var len1 = ret[1];
            if (ret[3]) {
                ptr1 = 0; len1 = 0;
                throw takeFromExternrefTable0(ret[2]);
            }
            deferred2_0 = ptr1;
            deferred2_1 = len1;
            return getStringFromWasm0(ptr1, len1);
        } finally {
            wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
        }
    }
    /**
     * @returns {bigint}
     */
    tick() {
        const ret = wasm.wasmgame_tick(this.__wbg_ptr);
        return BigInt.asUintN(64, ret);
    }
    /**
     * Raw pointer into WASM linear memory for zero-copy JS `Uint16Array` views.
     * @returns {number}
     */
    cells_ptr() {
        const ret = wasm.wasmgame_cells_ptr(this.__wbg_ptr);
        return ret >>> 0;
    }
}

const WasmInputTranslatorFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasminputtranslator_free(ptr >>> 0, 1));

export class WasmInputTranslator {

    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmInputTranslatorFinalization.unregister(this);
        return ptr;
    }

    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasminputtranslator_free(ptr, 0);
    }
    /**
     * @param {string} config_json
     */
    set_config(config_json) {
        const ptr0 = passStringToWasm0(config_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasminputtranslator_set_config(this.__wbg_ptr, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    on_piece_lock() {
        wasm.wasminputtranslator_on_piece_lock(this.__wbg_ptr);
    }
    /**
     * Zero-JSON bitmask translation for 60Hz hot paths:
     * bit0=left, bit1=right, bit2=soft_drop, bit3=hard_drop,
     * bit4=rotate_cw, bit5=rotate_ccw, bit6=rotate_180, bit7=hold, bit8=just_spawned.
     * @param {number} mask
     * @returns {number}
     */
    translate_mask(mask) {
        const ret = wasm.wasminputtranslator_translate_mask(this.__wbg_ptr, mask);
        return ret;
    }
    /**
     * @param {string} config_json
     */
    constructor(config_json) {
        const ptr0 = passStringToWasm0(config_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasminputtranslator_new(ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0] >>> 0;
        WasmInputTranslatorFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @param {string} raw_json
     * @param {boolean} just_spawned
     * @returns {number}
     */
    translate(raw_json, just_spawned) {
        const ptr0 = passStringToWasm0(raw_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasminputtranslator_translate(this.__wbg_ptr, ptr0, len0, just_spawned);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);

            } catch (e) {
                if (module.headers.get('Content-Type') != 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else {
                    throw e;
                }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);

    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };

        } else {
            return instance;
        }
    }
}

function __wbg_get_imports() {
    const imports = {};
    imports.wbg = {};
    imports.wbg.__wbindgen_init_externref_table = function() {
        const table = wasm.__wbindgen_export_0;
        const offset = table.grow(4);
        table.set(0, undefined);
        table.set(offset + 0, undefined);
        table.set(offset + 1, null);
        table.set(offset + 2, true);
        table.set(offset + 3, false);
        ;
    };
    imports.wbg.__wbindgen_string_new = function(arg0, arg1) {
        const ret = getStringFromWasm0(arg0, arg1);
        return ret;
    };
    imports.wbg.__wbindgen_throw = function(arg0, arg1) {
        throw new Error(getStringFromWasm0(arg0, arg1));
    };

    return imports;
}

function __wbg_init_memory(imports, memory) {

}

function __wbg_finalize_init(instance, module) {
    wasm = instance.exports;
    __wbg_init.__wbindgen_wasm_module = module;
    cachedUint16ArrayMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;


    wasm.__wbindgen_start();
    return wasm;
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (typeof module !== 'undefined') {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();

    __wbg_init_memory(imports);

    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }

    const instance = new WebAssembly.Instance(module, imports);

    return __wbg_finalize_init(instance, module);
}

async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;


    if (typeof module_or_path !== 'undefined') {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (typeof module_or_path === 'undefined') {
        module_or_path = new URL('alt_f_tetra_core_wasm_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    __wbg_init_memory(imports);

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync };
export default __wbg_init;
