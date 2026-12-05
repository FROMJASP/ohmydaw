// Gezond- en kapot-signaal voor de nood-updater in de app (docs/nood-updater.md). Komt er binnen
// 15 s geen `app_alive`, of meldt het foutscherm `app_broken`, dan biedt de app zelf (in Rust, met
// een venster van het systeem) een nieuwere versie aan. Hangt nergens van af: ook het foutscherm
// gebruikt dit. Een app van voor 0.228.0 kent de commando's niet; dat geeft niets.

type Internals = { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

function invokeApp(cmd: "app_alive" | "app_broken", args?: Record<string, unknown>) {
  try {
    const t = (window as unknown as { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__;
    void t?.invoke?.(cmd, args)?.catch(() => {});
  } catch {
    // buiten de app, of een oude app
  }
}

/** Het scherm staat. */
export function reportAlive() {
  invokeApp("app_alive");
}

/** Het foutscherm staat. */
export function reportBroken(message: string) {
  invokeApp("app_broken", { message: message.slice(0, 500) });
}
