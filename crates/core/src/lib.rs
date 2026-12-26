#![cfg_attr(not(feature = "std"), no_std)]
#![forbid(unsafe_code)]

extern crate alloc;

pub mod board;
pub mod engine;
pub mod fixed;
pub mod input;
pub mod kicks;
pub mod randomizer;
pub mod replay;
pub mod rng;
pub mod ruleset;
pub mod scenario;

pub use board::{Board, Cell};
pub use engine::{ActivePiece, GameState, GameStats, MatchStatus, PendingGarbage, SimEvent, SpinKind};
pub use fixed::Fixed16;
pub use input::{HandlingConfig, InputFrame, InputTranslator, RawInputState};
pub use kicks::RotationDir;
pub use replay::{
    combine_state_hashes, DeltaInput, PlayerReplay, PlayerVerificationStats, Replay,
    ReplaySignature, VerificationResult, REPLAY_SCHEMA_VERSION,
};
pub use rng::DeterministicRng;
pub use ruleset::{
    AttackTable, BoardConfig, CombatConfig, Coord, GravityConfig, GravityPoint,
    GravityProgressionMode, HoldConfig, KickTableConfig, LockConfig, LockResetMode,
    MechanicsConfig, PassthroughMode, PieceDef, RandomizerConfig, RotationConfig, Ruleset,
    RulesetError, SpinDetectionMode, WinCondition,
};
pub use scenario::{ScenarioConfig, SentinelConfig, SentinelPhase, SentinelState};
