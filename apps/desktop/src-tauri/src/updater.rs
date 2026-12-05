//! Static-manifest updater: cached checks, resumable SHA-256 verified download,
//! installer handoff.

use std::{
    fs,
    io::{Read, Write},
    path::Path,
    time::Duration,
};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tauri::Emitter;
use ureq::{Agent, AgentBuilder};

use crate::{
    models::{DownloadedUpdate, UpdateInfo},
    persistence,
};

const MANIFEST_URL: &str = "https://eveerme.github.io/MarkdownView/latest.json";
const DOWNLOAD_PROGRESS_EVENT: &str = "download-progress";
pub const APP_SAVE_EVENT: &str = "app-save";
const CHUNK_SIZE: usize = 64 * 1024;
pub const CACHE_MS: i64 = 6 * 60 * 60 * 1000;
pub const REQUEST_GAP_MS: i64 = 60 * 1000;

/// A transfer that dies mid-file is resumed from the bytes already on disk, so
/// a broken route costs a retry instead of the whole installer.
const DOWNLOAD_ATTEMPTS: usize = 4;
/// A stalled read is a dead route, not a slow one: no byte for this long means
/// the attempt is abandoned and resumed instead of hanging forever.
const READ_TIMEOUT: Duration = Duration::from_secs(60);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);

fn version_numbers(value: &str) -> Option<(u64, u64, u64)> {
    let value = value.strip_prefix('v').unwrap_or(value);
    let mut parts = value.split('.');
    let parse = |part: &str| -> Option<u64> {
        let digits: String = part.chars().take_while(char::is_ascii_digit).collect();

        if digits.is_empty() {
            None
        } else {
            digits.parse().ok()
        }
    };

    let major = parse(parts.next()?)?;
    let minor = parse(parts.next()?)?;
    let patch = parse(parts.next()?)?;

    Some((major, minor, patch))
}

/// Compares only the numeric `major.minor.patch` prefix; a prerelease of the
/// same numbers is therefore not newer than the released version.
pub fn is_newer(candidate: &str, current: &str) -> bool {
    match (version_numbers(candidate), version_numbers(current)) {
        (Some(next), Some(base)) => next > base,
        _ => false,
    }
}

fn required_text(value: &Value, key: &str) -> Result<String, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| format!("更新信息缺少 {key}"))
}

fn parse_update_info(value: &Value) -> Result<UpdateInfo, String> {
    let sha256 = required_text(value, "sha256")?;

    if sha256.len() != 64 || !sha256.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("更新信息的校验值无效".to_string());
    }

    let size = value
        .get("size")
        .and_then(Value::as_i64)
        .filter(|size| *size >= 0)
        .ok_or_else(|| "更新信息缺少 size".to_string())?;

    let url = required_text(value, "url")?;

    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("更新信息的下载地址无效".to_string());
    }

    let version = required_text(value, "version")?;

    if version.chars().any(|c| matches!(c, '/' | '\\' | ':')) {
        return Err("更新信息的版本号无效".to_string());
    }

    Ok(UpdateInfo {
        date: value
            .get("date")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        notes: value
            .get("notes")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        sha256: sha256.to_lowercase(),
        size,
        url,
        version,
    })
}

/// A request routed either through the proxy Windows configures or directly.
#[derive(Clone, Copy)]
struct Route {
    proxy: bool,
}

impl Route {
    /// The route the user's Windows settings ask for, when a proxy applies.
    fn system(url: &str) -> Option<Self> {
        system_proxy_for(url).map(|_| Self { proxy: true })
    }

    fn agent(self, url: &str) -> Agent {
        let builder = AgentBuilder::new()
            .timeout_connect(CONNECT_TIMEOUT)
            .timeout_read(READ_TIMEOUT);

        match self.proxy.then(|| system_proxy_for(url)).flatten() {
            Some(proxy) => builder.proxy(proxy).build(),
            None => builder.build(),
        }
    }
}

fn system_proxy_for(url: &str) -> Option<ureq::Proxy> {
    crate::proxy::system_proxy().and_then(|system| system.for_url(url))
}

pub fn fetch_manifest() -> Result<UpdateInfo, String> {
    // The proxy can be stale in the registry; a direct retry keeps a check
    // working after the proxy in front of it was switched off.
    let routes = match Route::system(MANIFEST_URL) {
        Some(route) => vec![route, Route { proxy: false }],
        None => vec![Route { proxy: false }],
    };
    let mut last_error = String::from("检查更新失败");

    for route in routes {
        let agent = route.agent(MANIFEST_URL);

        match fetch_manifest_with(&agent) {
            Ok(info) => return Ok(info),
            Err(error) => last_error = error,
        }
    }

    Err(last_error)
}

fn fetch_manifest_with(agent: &Agent) -> Result<UpdateInfo, String> {
    let response = agent
        .get(MANIFEST_URL)
        .call()
        .map_err(|error| format!("检查更新失败：{error}"))?;

    if response.status() != 200 {
        return Err(format!("检查更新失败（HTTP {}）", response.status()));
    }

    let payload: Value = response
        .into_json()
        .map_err(|error| format!("检查更新失败：{error}"))?;

    parse_update_info(&payload)
}

pub fn download_update_blocking(
    app: &tauri::AppHandle,
    info: &UpdateInfo,
    data_dir: &Path,
) -> Result<DownloadedUpdate, String> {
    let directory = data_dir.join("updates");
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let target = directory.join(format!("MarkdownView-{}.exe", info.version));
    let partial = directory.join(format!("MarkdownView-{}.exe.part", info.version));

    let total = u64::try_from(info.size).unwrap_or(0);
    let proxy = Route::system(&info.url);

    resume_download(
        &info.url,
        &info.sha256,
        total,
        &partial,
        DOWNLOAD_ATTEMPTS,
        |attempt, previous_added| {
            // The proxy goes first. An attempt that delivered no byte means the
            // route is dead or the registry entry is stale, so every attempt
            // after it goes direct. The last attempt is always direct, so a
            // proxy that stalls cannot block the update for good.
            let proxied = proxy.is_some()
                && attempt + 1 < DOWNLOAD_ATTEMPTS
                && !(attempt > 0 && previous_added == 0);

            Route { proxy: proxied }.agent(&info.url)
        },
        |downloaded| {
            let _ = app.emit(
                DOWNLOAD_PROGRESS_EVENT,
                json!({ "downloaded": downloaded, "total": total }),
            );
        },
    )?;

    if target.exists() {
        fs::remove_file(&target).map_err(|error| error.to_string())?;
    }

    fs::rename(&partial, &target).map_err(|error| error.to_string())?;

    Ok(DownloadedUpdate {
        path: crate::files::to_string(&target),
    })
}

/// Fills `partial` with the installer at `url` and checks it against
/// `expected_sha256`, retrying with a fresh attempt after a transfer that died
/// mid-file. A complete file whose digest does not match is discarded, so a
/// resumed transfer never continues onto bytes that failed verification.
fn resume_download(
    url: &str,
    expected_sha256: &str,
    total: u64,
    partial: &Path,
    attempts: usize,
    mut agent_for_attempt: impl FnMut(usize, u64) -> Agent,
    mut report: impl FnMut(u64),
) -> Result<(), String> {
    let mut last_error = String::from("下载更新失败");
    let mut previous_added = 0_u64;

    for attempt in 0..attempts {
        let before = partial_len(partial);
        let agent = agent_for_attempt(attempt, previous_added);

        match transfer_once(&agent, url, partial, total, &mut report) {
            Ok(written) if total == 0 || written == total => {
                if sha256_of(partial)? == expected_sha256.to_lowercase() {
                    return Ok(());
                }

                let _ = fs::remove_file(partial);
                last_error = "安装包校验失败，正在重新下载".to_string();
            }
            Ok(written) => {
                last_error = format!("更新下载中断（{written} / {total} 字节），正在重试");
            }
            Err(error) => last_error = error,
        }

        previous_added = partial_len(partial).saturating_sub(before);
        report(partial_len(partial));
    }

    Err(last_error)
}

fn partial_len(partial: &Path) -> u64 {
    fs::metadata(partial).map(|meta| meta.len()).unwrap_or(0)
}

fn sha256_of(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; CHUNK_SIZE];

    loop {
        let read = file.read(&mut buffer).map_err(|error| error.to_string())?;

        if read == 0 {
            break;
        }

        hasher.update(&buffer[..read]);
    }

    Ok(hex::encode(hasher.finalize()))
}

/// One transfer, resuming at the length of the partial file. A server that
/// ignores `Range` answers 200 instead of 206, and the file starts over.
/// Returns the number of bytes the partial file holds afterwards.
fn transfer_once(
    agent: &Agent,
    url: &str,
    partial: &Path,
    total: u64,
    report: &mut impl FnMut(u64),
) -> Result<u64, String> {
    let downloaded = partial_len(partial);

    if total > 0 && downloaded == total {
        return Ok(downloaded);
    }

    let mut request = agent.get(url);

    if downloaded > 0 {
        request = request.set("Range", &format!("bytes={downloaded}-"));
    }

    let response = request
        .call()
        .map_err(|error| format!("下载更新失败：{error}"))?;
    let status = response.status();

    if status != 200 && status != 206 {
        return Err(format!("下载更新失败（HTTP {status}）"));
    }

    // 206 continues the existing file; 200 means the whole installer arrived,
    // so whatever was on disk is replaced from the first byte.
    let resuming = downloaded > 0 && status == 206;
    let mut file = if resuming {
        fs::OpenOptions::new()
            .append(true)
            .open(partial)
            .map_err(|error| error.to_string())?
    } else {
        fs::File::create(partial).map_err(|error| error.to_string())?
    };

    let mut reader = response.into_reader();
    let mut buffer = [0_u8; CHUNK_SIZE];
    let mut written = if resuming { downloaded } else { 0 };
    let mut reported = written;

    loop {
        let read = match reader.read(&mut buffer) {
            Ok(read) => read,
            // A route that dies mid-body reports an I/O error instead of an
            // early end of stream, so the bytes already written are named here
            // for the retry that resumes from them.
            Err(error) => {
                let _ = file.flush();

                return Err(format!("更新下载中断（{written} / {total} 字节）：{error}"));
            }
        };

        if read == 0 {
            break;
        }

        file.write_all(&buffer[..read])
            .map_err(|error| error.to_string())?;
        written += read as u64;

        // A few MB/s against 64 KiB chunks would flood the renderer; progress
        // only needs to move often enough to look alive.
        if written - reported >= (CHUNK_SIZE as u64) * 16 {
            reported = written;
            report(written);
        }
    }

    file.flush().map_err(|error| error.to_string())?;

    Ok(written)
}

/// Hand the installer to a detached waiter: it runs after this app exits, then
/// reopens the app. Waiting for the process id lets the renderer flush edits
/// and release the executable before NSIS replaces it.
pub fn install_and_relaunch(setup: &Path, exe: &Path, pid: u32) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;

        let quoted = |path: &Path| {
            format!("'{}'", crate::files::to_string(path).replace('\'', "''"))
        };
        let setup = quoted(setup);
        let exe = quoted(exe);
        let script = format!(
            "Wait-Process -Id {pid} -Timeout 30 -ErrorAction SilentlyContinue; try {{ Start-Process -FilePath {setup} -ArgumentList '/S' -WindowStyle Hidden -Wait }} finally {{ if (Test-Path -LiteralPath {exe}) {{ Start-Process -FilePath {exe} }} }}"
        );

        std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                &script,
            ])
            .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("启动安装程序失败：{error}"))
    }

    #[cfg(not(windows))]
    {
        let _ = (pid, exe);
        std::process::Command::new(setup)
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("启动安装程序失败：{error}"))
    }
}

pub fn now_ms() -> i64 {
    persistence::now_ms()
}

#[cfg(test)]
mod tests {
    use std::{
        io::{BufRead, BufReader},
        net::{TcpListener, TcpStream},
        sync::{
            Arc, Mutex,
            atomic::{AtomicUsize, Ordering},
        },
        thread,
    };

    use super::*;

    #[test]
    fn compares_only_numeric_version_prefixes() {
        assert!(is_newer("0.5.0", "0.4.2"));
        assert!(is_newer("1.0.0-beta.1", "0.9.9"));
        assert!(!is_newer("0.4.2", "0.4.2"));
        assert!(!is_newer("0.4.2-beta.1", "0.4.2"));
        assert!(!is_newer("0.3.9", "0.4.2"));
        assert!(is_newer("v1.2.3", "0.4.2"));
        assert_eq!(version_numbers("1.2.3-rc.1"), Some((1, 2, 3)));
    }

    /// Serves `body` on a loopback port, honoring `Range` the way a release
    /// host does. The behavior closure decides each response, so a test can cut
    /// the first transfer mid-body the way a flaky route does.
    struct UpdateServer {
        port: u16,
        ranges: Arc<Mutex<Vec<Option<String>>>>,
        stop: Arc<AtomicUsize>,
        _handle: thread::JoinHandle<()>,
    }

    impl UpdateServer {
        fn start(
            body: Vec<u8>,
            mut behavior: impl FnMut(usize) -> ServerPlan + Send + 'static,
        ) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
            let port = listener.local_addr().expect("addr").port();
            let ranges = Arc::new(Mutex::new(Vec::new()));
            let stop = Arc::new(AtomicUsize::new(0));
            let seen = Arc::clone(&ranges);
            let done = Arc::clone(&stop);
            let payload = Arc::new(body);

            let handle = thread::spawn(move || {
                for connection in listener.incoming() {
                    if done.load(Ordering::SeqCst) == 1 {
                        break;
                    }

                    let Ok(stream) = connection else { continue };
                    let Ok(request) = read_request(&stream) else {
                        continue;
                    };
                    let index = {
                        let mut seen = seen.lock().expect("ranges");
                        seen.push(request.range.clone());

                        seen.len() - 1
                    };
                    let plan = behavior(index);

                    let _ = serve(&stream, &payload, request.range.as_deref(), plan);
                }
            });

            Self {
                port,
                ranges,
                stop,
                _handle: handle,
            }
        }

        fn url(&self) -> String {
            format!("http://127.0.0.1:{}/MarkdownView.exe", self.port)
        }

        fn ranges(&self) -> Vec<Option<String>> {
            self.ranges.lock().expect("ranges").clone()
        }
    }

    impl Drop for UpdateServer {
        fn drop(&mut self) {
            self.stop.store(1, Ordering::SeqCst);
            let _ = TcpStream::connect(("127.0.0.1", self.port));
        }
    }

    #[derive(Clone, Copy)]
    enum ServerPlan {
        /// Send the whole remaining body.
        Complete,
        /// Send only this many bytes of the remaining body, then hang up.
        Cut(usize),
        /// Answer 200 with the whole body even when a range was requested.
        IgnoreRange,
    }

    struct ServerRequest {
        range: Option<String>,
    }

    fn read_request(stream: &TcpStream) -> std::io::Result<ServerRequest> {
        let mut reader = BufReader::new(stream);
        let mut range = None;

        loop {
            let mut line = String::new();

            if reader.read_line(&mut line)? == 0 {
                break;
            }

            let trimmed = line.trim_end();

            if trimmed.is_empty() {
                break;
            }

            if let Some(value) = trimmed.strip_prefix("Range: ") {
                range = Some(value.to_owned());
            }
        }

        Ok(ServerRequest { range })
    }

    fn serve(
        mut stream: &TcpStream,
        body: &[u8],
        range: Option<&str>,
        plan: ServerPlan,
    ) -> std::io::Result<()> {
        let start = match (plan, range.and_then(parse_range_start)) {
            (ServerPlan::IgnoreRange, _) => 0,
            (_, Some(start)) if start <= body.len() => start,
            _ => 0,
        };
        let slice = &body[start..];
        let status = if start > 0 && !matches!(plan, ServerPlan::IgnoreRange) {
            "206 Partial Content"
        } else {
            "200 OK"
        };

        write!(
            stream,
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n",
            slice.len()
        )?;

        match plan {
            ServerPlan::Cut(limit) => {
                stream.write_all(&slice[..limit.min(slice.len())])?;
                stream.flush()
            }
            _ => {
                stream.write_all(slice)?;
                stream.flush()
            }
        }
    }

    fn parse_range_start(value: &str) -> Option<usize> {
        value
            .strip_prefix("bytes=")?
            .split('-')
            .next()?
            .parse()
            .ok()
    }

    fn direct_agent() -> Agent {
        AgentBuilder::new()
            .timeout_connect(Duration::from_secs(5))
            .timeout_read(Duration::from_secs(5))
            .build()
    }

    fn sample_body() -> Vec<u8> {
        (0..300_000_u32).map(|value| (value % 251) as u8).collect()
    }

    fn digest(body: &[u8]) -> String {
        hex::encode(Sha256::digest(body))
    }

    fn scratch(name: &str) -> std::path::PathBuf {
        let directory = std::env::temp_dir().join("markdownview-updater-tests");
        fs::create_dir_all(&directory).expect("scratch");
        let path = directory.join(name);
        let _ = fs::remove_file(&path);

        path
    }

    #[test]
    fn resumes_an_interrupted_transfer_from_the_bytes_on_disk() {
        let body = sample_body();
        let server = UpdateServer::start(body.clone(), |index| {
            if index == 0 {
                ServerPlan::Cut(120_000)
            } else {
                ServerPlan::Complete
            }
        });
        let partial = scratch("resume.part");

        resume_download(
            &server.url(),
            &digest(&body),
            body.len() as u64,
            &partial,
            4,
            |_, _| direct_agent(),
            |_| {},
        )
        .expect("download resumes");

        assert_eq!(fs::read(&partial).expect("partial"), body);
        assert_eq!(
            server.ranges(),
            vec![None, Some("bytes=120000-".to_string())]
        );
    }

    #[test]
    fn restarts_when_the_server_ignores_a_range_request() {
        let body = sample_body();
        let server = UpdateServer::start(body.clone(), |index| {
            if index == 0 {
                ServerPlan::Cut(90_000)
            } else {
                ServerPlan::IgnoreRange
            }
        });
        let partial = scratch("ignore-range.part");

        resume_download(
            &server.url(),
            &digest(&body),
            body.len() as u64,
            &partial,
            4,
            |_, _| direct_agent(),
            |_| {},
        )
        .expect("download restarts");

        assert_eq!(fs::read(&partial).expect("partial"), body);
        assert_eq!(server.ranges().len(), 2);
    }

    #[test]
    fn gives_up_after_the_attempts_run_out() {
        let body = sample_body();
        let server = UpdateServer::start(body.clone(), |_| ServerPlan::Cut(1_000));
        let partial = scratch("gives-up.part");

        let error = resume_download(
            &server.url(),
            &digest(&body),
            body.len() as u64,
            &partial,
            3,
            |_, _| direct_agent(),
            |_| {},
        )
        .expect_err("every attempt is cut short");

        assert!(error.contains("更新下载中断"), "{error}");
        // Each attempt appended its 1000 bytes before the route died.
        assert_eq!(fs::read(&partial).expect("partial").len(), 3_000);
    }

    #[test]
    fn replaces_a_stale_partial_file_whose_digest_does_not_match() {
        let body = sample_body();
        let server = UpdateServer::start(body.clone(), |_| ServerPlan::Complete);
        let partial = scratch("bad-digest.part");
        fs::write(&partial, vec![0_u8; body.len()]).expect("seed");

        resume_download(
            &server.url(),
            &digest(&body),
            body.len() as u64,
            &partial,
            2,
            |_, _| direct_agent(),
            |_| {},
        )
        .expect("the stale file is downloaded again");

        assert_eq!(fs::read(&partial).expect("partial"), body);
        assert_eq!(server.ranges().len(), 1);
    }

    #[test]
    fn reports_a_digest_no_attempt_can_satisfy() {
        let body = sample_body();
        let server = UpdateServer::start(body.clone(), |_| ServerPlan::Complete);
        let partial = scratch("wrong-digest.part");
        let wrong = "0".repeat(64);

        let error = resume_download(
            &server.url(),
            &wrong,
            body.len() as u64,
            &partial,
            2,
            |_, _| direct_agent(),
            |_| {},
        )
        .expect_err("no download matches the manifest");

        assert!(error.contains("校验失败"), "{error}");
        assert!(!partial.exists());
    }

    #[test]
    fn tells_the_retry_how_much_the_last_attempt_added() {
        let body = sample_body();
        let server = UpdateServer::start(body.clone(), |_| ServerPlan::Cut(50_000));
        let partial = scratch("added-bytes.part");
        let observed = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&observed);

        let _ = resume_download(
            &server.url(),
            &digest(&body),
            body.len() as u64,
            &partial,
            3,
            move |attempt, previous| {
                seen.lock().expect("seen").push((attempt, previous));

                direct_agent()
            },
            |_| {},
        );

        assert_eq!(
            *observed.lock().expect("observed"),
            vec![(0, 0), (1, 50_000), (2, 50_000)]
        );
    }

    /// Manual smoke test against the live release: `cargo test --lib -- --ignored`.
    /// It proves the shipped client reads the manifest and streams the installer
    /// through whatever route Windows is configured with, which no loopback
    /// server can: the route is the thing that was broken.
    #[test]
    #[ignore = "reaches the network and downloads the published installer"]
    fn downloads_the_live_release_through_the_configured_route() {
        let info = match fetch_manifest() {
            Ok(info) => info,
            Err(error) => {
                println!("no update available: {error}");

                return;
            }
        };

        println!(
            "manifest: version {} ({} bytes) via {:?}",
            info.version,
            info.size,
            Route::system(&info.url).map(|route| route.proxy)
        );

        let routes = match Route::system(&info.url) {
            Some(route) => vec![route, Route { proxy: false }],
            None => vec![Route { proxy: false }],
        };
        let partial = scratch("live-installer.part");
        let mut last_error = String::new();
        let started = std::time::Instant::now();

        for route in routes {
            let agent = route.agent(&info.url);

            match transfer_once(
                &agent,
                &info.url,
                &partial,
                u64::try_from(info.size).unwrap_or(0),
                &mut |written| println!("  {written} bytes"),
            ) {
                Ok(written) if written == u64::try_from(info.size).unwrap_or(0) => {
                    println!(
                        "downloaded {written} bytes in {:?} (proxy: {})",
                        started.elapsed(),
                        route.proxy
                    );

                    assert_eq!(
                        sha256_of(&partial).expect("digest"),
                        info.sha256,
                        "the installer did not match its manifest"
                    );
                    let _ = fs::remove_file(&partial);

                    return;
                }
                Ok(written) => last_error = format!("incomplete: {written} bytes"),
                Err(error) => last_error = error,
            }
        }

        panic!("the live installer never downloaded: {last_error}");
    }
}
