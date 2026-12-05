//! Gives the Windows executable its icon and version details.

fn main() {
    println!("cargo:rerun-if-changed=../../packaging/windows/zic.ico");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=ZIC_WRITE_ICON");
    // Redrawing the icon file needs a build, and the build needs the file.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") || std::env::var_os("ZIC_WRITE_ICON").is_some() {
        return;
    }
    let version = std::env::var("CARGO_PKG_VERSION").unwrap();
    let mut numbers: Vec<u16> = version.split(['.', '-']).map_while(|part| part.parse().ok()).collect();
    numbers.resize(4, 0);
    let list = numbers.iter().map(u16::to_string).collect::<Vec<_>>().join(",");
    let icon = std::path::Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../packaging/windows/zic.ico");
    let script = format!(
        r#"1 ICON "{icon}"
1 VERSIONINFO
FILEVERSION {list}
PRODUCTVERSION {list}
FILEOS 0x40004
FILETYPE 1
{{
  BLOCK "StringFileInfo"
  {{
    BLOCK "040904B0"
    {{
      VALUE "ProductName", "Zic"
      VALUE "FileDescription", "Zic"
      VALUE "ProductVersion", "{version}"
      VALUE "FileVersion", "{version}"
      VALUE "OriginalFilename", "zic.exe"
      VALUE "InternalName", "zic"
    }}
  }}
  BLOCK "VarFileInfo"
  {{
    VALUE "Translation", 0x0409, 0x04B0
  }}
}}
"#,
        icon = icon.display().to_string().replace(std::path::MAIN_SEPARATOR, "/"),
    );
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("zic.rc");
    std::fs::write(&out, script).unwrap();
    embed_resource::compile(&out, embed_resource::NONE).manifest_required().unwrap();
}
