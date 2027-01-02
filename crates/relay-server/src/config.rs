use std::env;

/// Typed configuration and DoS/memory limits for the Alt-F-Tetra relay server.
#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub bind_addr: String,
    pub server_id: String,
    pub peer_urls: Vec<String>,
    /// Allowed CORS origins. Empty means allow any origin (suitable for public community nodes).
    pub cors_origins: Vec<String>,
    pub max_rooms: usize,
    pub max_ws_connections: usize,
    pub max_frontier_bounties: usize,
    pub max_ws_message_bytes: usize,
    pub max_banned_per_room: usize,
    pub max_muted_per_room: usize,
    pub max_matchmaking_queue: usize,
    pub max_rtc_payload_bytes: usize,
    pub max_round_input_log_per_peer: usize,
    pub max_round_input_log_peers: usize,
    pub federation_peer_ttl_secs: u64,
    pub federation_max_response_bytes: usize,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            bind_addr: String::from("0.0.0.0:8080"),
            server_id: String::from("alt-f-tetra-relay-local"),
            peer_urls: Vec::new(),
            cors_origins: Vec::new(),
            max_rooms: 1_000,
            max_ws_connections: 4_000,
            max_frontier_bounties: 5_000,
            max_ws_message_bytes: 320 * 1024,
            max_banned_per_room: 256,
            max_muted_per_room: 256,
            max_matchmaking_queue: 2_000,
            max_rtc_payload_bytes: 16 * 1024,
            max_round_input_log_per_peer: 18_000,
            max_round_input_log_peers: 32,
            federation_peer_ttl_secs: 60,
            federation_max_response_bytes: 1024 * 1024,
        }
    }
}

impl ServerConfig {
    pub fn from_env_and_args() -> Self {
        let mut cfg = Self::default();
        let default_port = env::var("PORT").unwrap_or_else(|_| String::from("8080"));
        cfg.bind_addr = format!("0.0.0.0:{default_port}");
        if let Ok(sid) = env::var("SERVER_ID") {
            if !sid.trim().is_empty() {
                cfg.server_id = sid.trim().to_string();
            }
        }
        if let Ok(origins) = env::var("CORS_ORIGINS") {
            cfg.cors_origins = parse_csv(&origins);
        }

        let args: Vec<String> = env::args().skip(1).collect();
        let mut i = 0;
        while i < args.len() {
            match args[i].as_str() {
                "--bind" if i + 1 < args.len() => {
                    cfg.bind_addr = args[i + 1].clone();
                    i += 2;
                }
                "--server-id" if i + 1 < args.len() => {
                    cfg.server_id = args[i + 1].clone();
                    i += 2;
                }
                "--peers" if i + 1 < args.len() => {
                    cfg.peer_urls = parse_csv(&args[i + 1]);
                    i += 2;
                }
                "--cors-origins" if i + 1 < args.len() => {
                    cfg.cors_origins = parse_csv(&args[i + 1]);
                    i += 2;
                }
                _ => {
                    i += 1;
                }
            }
        }
        cfg
    }
}

fn parse_csv(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}
