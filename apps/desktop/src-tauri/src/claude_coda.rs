//! La coda dei messaggi di Claude Code (#396): ciò che la CLI marca `@internal` e che Reasonance **scrive** sullo stdin. Sta qui e solo qui;
//! il lato TS lo legge in `packages/transport-contract/src/claude-coda.ts`. Provato dal vivo il 24/12/2026 su Claude Code 2.1.357
//! (`reasonance-interno`, `396-dal-vivo`):
//!
//! - un messaggio scritto a metà turno con un `uuid` non è mai rifiutato: la CLI lo tiene in fila, lo legge alla richiesta al modello
//!   dopo il passo in corso (stesso turno) o, se il turno non ha altri passi, lo fa partire da sola come turno nuovo; e dice che cosa ne fa
//!   con `command_lifecycle` (`queued`, `started`, `completed`, `cancelled`). **Senza `uuid` la CLI non dice niente**;
//! - `control_request` `cancel_async_message` con `message_uuid` toglie dalla fila un messaggio non ancora preso, senza toccare il turno;
//! - `control_request` `interrupt` con `cancel_queued: true` ferma il turno **e** svuota la fila: senza, il messaggio in fila parte da solo
//!   subito dopo («Ferma» lo lascerebbe lavorare). L'`interrupt` semplice lascia la fila com'è;
//! - `control_request` `interrupt` con `send_now: true` e `message_uuid` è «Ferma e manda ora» su un messaggio già in fila: la CLI ferma il turno e
//!   comincia lei quel messaggio (`command_lifecycle` `started`), gli altri restano in fila. È il modo di dirlo che non rimanda niente con un id nuovo.
//!
//! Se la CLI non dichiara `msg_lifecycle_v1`, `interrupt_cancel_queued_v1` e `interrupt_send_now_v1` in `system/init`, la chat non manda messaggi a metà turno e li
//! tiene lei (`MidTurnMode` `after-turn`): niente di ciò che segue viene scritto.

use serde_json::{json, Value};

/// L'`uuid` di un messaggio dell'utente: il campo con cui la CLI lo nomina negli eventi `command_lifecycle`. Si scrive solo se la chat
/// ne ha dato uno (i messaggi che aprono un turno non ne hanno bisogno).
pub(crate) fn con_uuid(riga: &mut Value, uuid: Option<&str>) {
    if let Some(u) = uuid.filter(|u| !u.is_empty()) {
        riga["uuid"] = json!(u);
    }
}

/// Toglie dalla fila un messaggio non ancora preso: `{"type":"control_request","request":{"subtype":"cancel_async_message","message_uuid":…}}`.
pub(crate) fn riga_ritira(request_id: &str, uuid: &str) -> String {
    json!({
        "type": "control_request",
        "request_id": request_id,
        "request": { "subtype": "cancel_async_message", "message_uuid": uuid }
    })
    .to_string()
}

/// «Ferma»: `interrupt`, e con `drop_queued` anche `cancel_queued: true`, che svuota la fila (nessun messaggio parte da solo dopo). Con `send_now` è «Ferma e manda ora» su un
/// messaggio che la CLI ha in fila (`send_now: true` e `message_uuid`, capacità `interrupt_send_now_v1`): la CLI ferma il turno e comincia lei quel messaggio, gli altri
/// restano in fila. Nessun messaggio si rimanda, nessun id nuovo.
pub(crate) fn riga_interrupt(request_id: &str, drop_queued: bool, send_now: Option<&str>) -> String {
    let mut request = json!({ "subtype": "interrupt" });
    if drop_queued {
        request["cancel_queued"] = json!(true);
    }
    if let Some(uuid) = send_now.filter(|u| !u.is_empty()) {
        request["send_now"] = json!(true);
        request["message_uuid"] = json!(uuid);
    }
    json!({ "type": "control_request", "request_id": request_id, "request": request }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn il_messaggio_porta_il_suo_uuid_solo_se_ce_n_e_uno() {
        let mut con = json!({ "type": "user", "message": { "role": "user", "content": [] } });
        con_uuid(&mut con, Some("11111111-1111-4111-8111-111111111111"));
        assert_eq!(con["uuid"], "11111111-1111-4111-8111-111111111111");
        let mut senza = json!({ "type": "user" });
        con_uuid(&mut senza, None);
        con_uuid(&mut senza, Some(""));
        assert!(senza.get("uuid").is_none(), "un messaggio che apre un turno non ha uuid: {senza}");
    }

    #[test]
    fn il_ritiro_nomina_il_messaggio() {
        let v: Value = serde_json::from_str(&riga_ritira("req-ritira-1", "u-2")).unwrap();
        assert_eq!(v["type"], "control_request");
        assert_eq!(v["request_id"], "req-ritira-1");
        assert_eq!(v["request"]["subtype"], "cancel_async_message");
        assert_eq!(v["request"]["message_uuid"], "u-2");
    }

    #[test]
    fn ferma_svuota_la_fila_solo_se_glielo_si_chiede() {
        let semplice: Value = serde_json::from_str(&riga_interrupt("req-interrupt-1", false, None)).unwrap();
        assert_eq!(semplice["request"]["subtype"], "interrupt");
        assert!(semplice["request"].get("cancel_queued").is_none(), "l'interrupt semplice lascia la fila: {semplice}");
        let con: Value = serde_json::from_str(&riga_interrupt("req-interrupt-2", true, None)).unwrap();
        assert_eq!(con["request"]["subtype"], "interrupt");
        assert_eq!(con["request"]["cancel_queued"], true);
    }

    #[test]
    fn manda_ora_nomina_il_messaggio_e_non_svuota_la_fila() {
        let v: Value = serde_json::from_str(&riga_interrupt("req-interrupt-3", false, Some("u-2"))).unwrap();
        assert_eq!(v["request"]["subtype"], "interrupt");
        assert_eq!(v["request"]["send_now"], true);
        assert_eq!(v["request"]["message_uuid"], "u-2");
        assert!(v["request"].get("cancel_queued").is_none(), "gli altri messaggi restano in fila: {v}");
    }
}
