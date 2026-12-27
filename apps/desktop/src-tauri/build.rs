fn main() {
    println!("cargo:rerun-if-changed=../../../courses/javascript-seven.json");
    let manifest = tauri_build::AppManifest::new().commands(&["studio", "export_json"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("build Tauri shell");
}
