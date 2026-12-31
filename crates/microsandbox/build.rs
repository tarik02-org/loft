use std::error::Error;

/// What `Runtime.ts` of the plugin says of the files of microsandbox, for the system that this is built for.
fn name_runtime() -> Result<(), Box<dyn Error>> {
    println!("cargo::rerun-if-changed=runtime.json");
    let runtime: serde_json::Value = serde_json::from_str(&std::fs::read_to_string("runtime.json")?)?;
    let (system, arch) = (
        std::env::var("CARGO_CFG_TARGET_OS")?,
        std::env::var("CARGO_CFG_TARGET_ARCH")?,
    );
    let file = &runtime["files"][format!("{system}-{arch}")];
    for (name, value) in [
        ("VERSION", &runtime["version"]),
        ("FILE", &file["name"]),
        ("SHA256", &file["sha256"]),
    ] {
        let value = value.as_str().ok_or("microsandbox has nothing for this system")?;
        println!("cargo::rustc-env=RUNTIME_{name}={value}");
    }
    Ok(())
}

fn main() -> Result<(), Box<dyn Error>> {
    name_runtime()?;
    loft_rpc_build::generate("protocol.json")
}
