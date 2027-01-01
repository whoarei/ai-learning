fn main() {
    println!("cargo:rerun-if-changed=../../../courses/javascript-seven.json");
    let manifest = tauri_build::AppManifest::new().commands(&[
        "studio",
        "export_json",
        "update_info",
        "check_update",
        "install_update",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("build Tauri shell");
}
