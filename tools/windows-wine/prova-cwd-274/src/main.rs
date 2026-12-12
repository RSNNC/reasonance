//! #274 su un Windows: la cwd di un processo, come la legge `sysinfo` (dal PEB), contro la cartella del progetto
//! canonicalizzata con `std::fs::canonicalize` (come faceva `dev_server::find_for_project`) e con `dunce::canonicalize` (come
//! fa oggi). Esce con 0 se la premessa del difetto è vera (la forma di `std` NON è uguale alla cwd) e la correzione tiene
//! (quella di `dunce` sì, e anche il ripiego che normalizza la cwd); con 1 se la correzione non tiene; con 2 se la premessa
//! non vale più (ora anche `std` coincide: la prova non dimostra più niente).
use std::path::Path;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

fn main() {
    if std::env::args().nth(1).as_deref() == Some("dormi") {
        std::thread::sleep(std::time::Duration::from_secs(25));
        return;
    }
    let dir = std::env::temp_dir().join("progetto-274");
    std::fs::create_dir_all(&dir).unwrap();
    // un processo vero con la cartella come cwd: la cwd si legge dal sistema operativo, non si simula
    let mut figlio = std::process::Command::new(std::env::current_exe().unwrap())
        .arg("dormi")
        .current_dir(&dir)
        .spawn()
        .unwrap();
    std::thread::sleep(std::time::Duration::from_millis(1500));
    let mut sys = System::new().expect("sysinfo");
    let pid = Pid::from_u32(figlio.id());
    sys.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[pid]),
        true,
        ProcessRefreshKind::nothing().with_cwd(UpdateKind::Always),
    );
    let cwd = sys.process(pid).and_then(|p| p.cwd()).map(Path::to_path_buf);
    let std_canon = std::fs::canonicalize(&dir).unwrap();
    let dunce_canon = dunce::canonicalize(&dir).unwrap();
    let _ = figlio.kill();
    let _ = figlio.wait();

    println!("cartella scritta da noi : {}", dir.display());
    println!("cwd letta da sysinfo    : {cwd:?}");
    println!("std::fs::canonicalize   : {}", std_canon.display());
    println!("dunce::canonicalize     : {}", dunce_canon.display());
    let Some(cwd) = cwd else {
        println!("sysinfo non ha letto la cwd: niente da confrontare");
        std::process::exit(1);
    };
    let prima = cwd == std_canon;
    let oggi = cwd == dunce_canon;
    let ripiego = dunce::canonicalize(&cwd).is_ok_and(|r| r == dunce_canon);
    println!("PRIMA  (std canonicalize == cwd)            : {prima}");
    println!("OGGI   (dunce canonicalize == cwd)          : {oggi}");
    println!("OGGI   (ripiego dunce(cwd) == dunce(root))  : {ripiego}");
    if prima {
        println!("la premessa di #274 non vale più su questo sistema");
        std::process::exit(2);
    }
    if !(oggi && ripiego) {
        println!("la correzione non tiene");
        std::process::exit(1);
    }
}
