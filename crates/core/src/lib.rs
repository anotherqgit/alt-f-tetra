#![cfg_attr(not(feature = "std"), no_std)]
#![forbid(unsafe_code)]

extern crate alloc;

pub mod board;
pub mod bot_bfs;
mod combat;
pub mod command;
pub mod engine;
pub mod fixed;
pub mod frontier_gen;
pub mod futures_dag;
pub mod genome;
pub mod input;
pub mod kicks;
pub mod match_spec;
pub mod mechanics_vm;
pub mod randomizer;
pub mod replay;
pub mod rng;
pub mod ruleset;
pub mod scenario;
pub mod solver;
pub mod spatial_nnue;
pub mod spatial_nnue_weights;
mod spins;
pub mod state_dag;
pub mod zk_receipt;

pub use board::{Board, Cell};
pub use bot_bfs::{bfs_reachable_placements, BfsPlacement};
pub use command::DeterministicCommand;
pub use engine::{
    ActivePiece, GameState, GameStats, MatchStatus, NexusWellState, PendingGarbage,
    PieceEconomyState, SimEvent, SpinKind,
};
pub use fixed::Fixed16;
pub use frontier_gen::{
    generate_frontier_world, FrontierQualityReport, GeneratedFrontierWorld, PlayerDnaBias,
    SynthesizedLaw, WorldFingerprint,
};
pub use futures_dag::{
    bfs_bitboard_placements, clone_and_lock_bb, compute_realized_attack, search_futures_dag,
    BitboardPlacement, FuturesSearchOutput,
};
pub use spatial_nnue::{
    evaluate_spatial_state, extract_spatial_features, NeuralSearchConfig, SpatialBoardStats,
    SpatialEvalOutput, SpatialNnueModel,
};
pub use genome::{breed_rulesets, enforce_orthogonal_axis_caps, EvolvedRuleset, GenomeLineage};
pub use input::{HandlingConfig, InputFrame, InputTranslator, RawInputState};
pub use kicks::RotationDir;
pub use match_spec::{
    apply_json_merge_patch, AntiCheatPolicy, EliminationRule, MatchCapabilities, MatchSpec,
    RoleSpec, RoleTargeting, TopologyGraph, TopologyRuntime, TurnPolicy,
    MATCH_SPEC_SCHEMA_VERSION,
};
pub use mechanics_vm::{execute_program, MechanicsProgram, VmEffects, VmOp, VmRegisters, VmTrigger};
pub use replay::{
    combine_state_hashes, DeltaInput, PlayerReplay, PlayerVerificationStats, Replay,
    ReplaySignature, VerificationResult, REPLAY_SCHEMA_VERSION,
};
pub use rng::DeterministicRng;
pub use ruleset::{
    AttackTable, BoardConfig, BoardTopology, CombatConfig, Coord, FrontierTuningConfig,
    GravityConfig, GravityPoint, GravityProgressionMode, HoldConfig, KickTableConfig, LockConfig,
    LockResetMode, MechanicsConfig, PassthroughMode, PieceDef, RandomizerConfig, RotationConfig,
    Ruleset, RulesetError, ScoreTable, SpinDetectionMode, WinCondition,
};
pub use scenario::{ScenarioConfig, SentinelConfig, SentinelPhase, SentinelState, ShieldBreakRule};
pub use solver::{synthesize_puzzle, PuzzleSynthesisSpec, SynthesizedPlacement, SynthesizedPuzzle};
pub use state_dag::{StateDag, StateNode, StateNodeId, StateNodeMeta};
pub use zk_receipt::{
    prove_player_execution, prove_replay, verify_receipt_integrity, ZkCheckpoint,
    ZkExecutionReceipt, ZkPublicClaims, ZK_RECEIPT_VERSION,
};
