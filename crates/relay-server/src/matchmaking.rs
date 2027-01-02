use std::collections::{HashMap, VecDeque};
use std::f64::consts::PI;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::state::MatchmakingTicket;

pub const MAX_RANKED_PLAYERS: usize = 10_000;
pub const DEFAULT_QUEUE_ID: &str = "casual-1v1";
const GLICKO2_SCALE: f64 = 173.7178;
const GLICKO2_DEFAULT_TAU: f64 = 0.5;
const GLICKO2_EPSILON: f64 = 1e-6;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchmakingRulesConfig {
    pub schema_version: u32,
    pub queues: Vec<QueueDefinition>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueueDefinition {
    pub id: String,
    pub name: String,
    pub description: String,
    pub match_spec: String,
    pub first_to: u32,
    pub max_players: usize,
    pub rating_system: RatingSystemConfig,
    pub match_window: MatchWindowConfig,
    pub anti_cheat: QueueAntiCheatConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RatingSystemConfig {
    pub model: String,
    pub initial_mu: f64,
    pub initial_rd: f64,
    pub tau: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchWindowConfig {
    pub initial_band: f64,
    pub expand_per_sec: f64,
    pub max_band: f64,
    pub max_ping_ms: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueueAntiCheatConfig {
    pub verify_replay: bool,
    pub require_ed25519: bool,
}

impl MatchmakingRulesConfig {
    pub fn load_builtin() -> Self {
        const RAW: &str = include_str!("../../../data/matchmaking-rules.json");
        serde_json::from_str(RAW).expect("builtin data/matchmaking-rules.json must be valid JSON")
    }

    pub fn find_queue(&self, queue_id: &str) -> Option<&QueueDefinition> {
        self.queues.iter().find(|q| q.id == queue_id)
    }

    pub fn resolve_queue(&self, queue_id: Option<&str>) -> &QueueDefinition {
        queue_id
            .and_then(|qid| self.find_queue(qid))
            .or_else(|| self.find_queue(DEFAULT_QUEUE_ID))
            .unwrap_or(&self.queues[0])
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Glicko2Rating {
    pub mu: f64,
    pub rd: f64,
    pub sigma: f64,
    pub wins: u32,
    pub losses: u32,
    pub callsign: String,
}

impl Glicko2Rating {
    pub fn new(callsign: String, initial_mu: f64, initial_rd: f64) -> Self {
        Self { mu: initial_mu, rd: initial_rd, sigma: 0.06, wins: 0, losses: 0, callsign }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LeaderboardEntry {
    pub pubkey: String,
    pub callsign: String,
    pub mu: f64,
    pub rd: f64,
    pub sigma: f64,
    pub wins: u32,
    pub losses: u32,
}

#[inline]
fn g_phi(phi: f64) -> f64 {
    1.0 / (1.0 + 3.0 * phi * phi / (PI * PI)).sqrt()
}

#[inline]
fn expected_score(mu: f64, opp_mu: f64, opp_phi: f64) -> f64 {
    1.0 / (1.0 + (-g_phi(opp_phi) * (mu - opp_mu)).exp())
}

fn update_single_player(rating: &Glicko2Rating, opp: &Glicko2Rating, score: f64, tau: f64) -> (f64, f64, f64) {
    let mu = (rating.mu - 1500.0) / GLICKO2_SCALE;
    let phi = (rating.rd / GLICKO2_SCALE).max(0.05);
    let sigma = rating.sigma.clamp(0.01, 0.25);
    let opp_mu = (opp.mu - 1500.0) / GLICKO2_SCALE;
    let opp_phi = (opp.rd / GLICKO2_SCALE).max(0.05);

    let g = g_phi(opp_phi);
    let e = expected_score(mu, opp_mu, opp_phi).clamp(1e-6, 1.0 - 1e-6);
    let v = 1.0 / (g * g * e * (1.0 - e));
    let delta = v * g * (score - e);
    let a = (sigma * sigma).ln();
    let tau_sq = (tau.clamp(0.1, 1.2)).powi(2);
    let (phi_sq, delta_sq) = (phi * phi, delta * delta);

    let f = |x: f64| -> f64 {
        let ex = x.exp();
        (ex * (delta_sq - phi_sq - v - ex)) / (2.0 * (phi_sq + v + ex).powi(2)) - ((x - a) / tau_sq)
    };
    let mut big_a = a;
    let mut big_b = if delta_sq > phi_sq + v {
        (delta_sq - phi_sq - v).ln()
    } else {
        let mut k = 1.0;
        while f(a - k * tau) < 0.0 && k < 64.0 {
            k += 1.0;
        }
        a - k * tau
    };
    let (mut fa, mut fb) = (f(big_a), f(big_b));
    for _ in 0..64 {
        if (big_b - big_a).abs() <= GLICKO2_EPSILON || (fb - fa).abs() < 1e-12 {
            break;
        }
        let c = big_a + (big_a - big_b) * fa / (fb - fa);
        let fc = f(c);
        if fc * fb <= 0.0 {
            big_a = big_b;
            fa = fb;
        } else {
            fa *= 0.5;
        }
        big_b = c;
        fb = fc;
    }

    let new_sigma = (big_a / 2.0).exp().clamp(0.01, 0.25);
    let phi_star = (phi_sq + new_sigma * new_sigma).sqrt();
    let new_phi = 1.0 / ((1.0 / (phi_star * phi_star)) + (1.0 / v)).sqrt();
    let new_mu = mu + (new_phi * new_phi) * g * (score - e);
    (
        (new_mu * GLICKO2_SCALE + 1500.0).clamp(100.0, 4000.0),
        (new_phi * GLICKO2_SCALE).clamp(30.0, 350.0),
        new_sigma,
    )
}

/// Applies a simultaneous Glicko-2 rating update for a 1v1 match outcome.
pub fn update_glicko2_match(winner: &mut Glicko2Rating, loser: &mut Glicko2Rating) {
    update_glicko2_match_with_tau(winner, loser, GLICKO2_DEFAULT_TAU);
}

pub fn update_glicko2_match_with_tau(winner: &mut Glicko2Rating, loser: &mut Glicko2Rating, tau: f64) {
    let (w_snap, l_snap) = (winner.clone(), loser.clone());
    let (w_mu, w_rd, w_sigma) = update_single_player(&w_snap, &l_snap, 1.0, tau);
    let (l_mu, l_rd, l_sigma) = update_single_player(&l_snap, &w_snap, 0.0, tau);
    winner.mu = w_mu;
    winner.rd = w_rd;
    winner.sigma = w_sigma;
    winner.wins = winner.wins.saturating_add(1);
    loser.mu = l_mu;
    loser.rd = l_rd;
    loser.sigma = l_sigma;
    loser.losses = loser.losses.saturating_add(1);
}

pub fn record_ranked_result(
    leaderboard: &mut HashMap<String, Glicko2Rating>,
    winner_pk: &str,
    winner_callsign: &str,
    loser_pk: &str,
    loser_callsign: &str,
    cfg: &RatingSystemConfig,
) {
    if winner_pk == loser_pk {
        return;
    }
    let needs_insert = usize::from(!leaderboard.contains_key(winner_pk))
        + usize::from(!leaderboard.contains_key(loser_pk));
    if leaderboard.len() + needs_insert > MAX_RANKED_PLAYERS {
        return;
    }
    let mut w = leaderboard
        .remove(winner_pk)
        .unwrap_or_else(|| Glicko2Rating::new(winner_callsign.to_string(), cfg.initial_mu, cfg.initial_rd));
    let mut l = leaderboard
        .remove(loser_pk)
        .unwrap_or_else(|| Glicko2Rating::new(loser_callsign.to_string(), cfg.initial_mu, cfg.initial_rd));
    if !winner_callsign.is_empty() {
        w.callsign = winner_callsign.to_string();
    }
    if !loser_callsign.is_empty() {
        l.callsign = loser_callsign.to_string();
    }
    update_glicko2_match_with_tau(&mut w, &mut l, cfg.tau);
    leaderboard.insert(winner_pk.to_string(), w);
    leaderboard.insert(loser_pk.to_string(), l);
}

pub fn top_leaderboard(leaderboard: &HashMap<String, Glicko2Rating>, limit: usize) -> Vec<LeaderboardEntry> {
    let mut list: Vec<LeaderboardEntry> = leaderboard
        .iter()
        .map(|(pk, r)| LeaderboardEntry {
            pubkey: pk.clone(),
            callsign: r.callsign.clone(),
            mu: r.mu,
            rd: r.rd,
            sigma: r.sigma,
            wins: r.wins,
            losses: r.losses,
        })
        .collect();
    list.sort_by(|a, b| {
        b.mu.partial_cmp(&a.mu)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.pubkey.cmp(&b.pubkey))
    });
    list.truncate(limit);
    list
}

/// Queue-aware matchmaking window matcher (`initial_band + expand_per_sec * waited_secs` clamped to `max_band`).
pub fn try_match_pair(
    queue_id: &str,
    queue: &mut VecDeque<MatchmakingTicket>,
    queue_def: &QueueDefinition,
    candidate_mu: f64,
    now: Instant,
) -> Option<MatchmakingTicket> {
    let is_rated = queue_def.rating_system.model == "glicko2";
    let (mut best_idx, mut best_diff) = (None, f64::MAX);
    for (idx, ticket) in queue.iter().enumerate() {
        if ticket.queue_id != queue_id || ticket.control_tx.is_closed() {
            continue;
        }
        if !is_rated {
            best_idx = Some(idx);
            break;
        }
        let waited_secs = now.duration_since(ticket.queued_at).as_secs_f64();
        let allowed_band = (queue_def.match_window.initial_band
            + queue_def.match_window.expand_per_sec * waited_secs)
            .min(queue_def.match_window.max_band);
        let diff = (ticket.rating_mu - candidate_mu).abs();
        if diff <= allowed_band && diff < best_diff {
            best_diff = diff;
            best_idx = Some(idx);
        }
    }
    best_idx.and_then(|idx| queue.remove(idx))
}
