//! Not for master.
#![allow(clippy::unwrap_used)]

use std::path::PathBuf;
use std::time::Instant;

use loft_microsandbox::library::{Library, Microsandbox};
use loft_microsandbox::machines::Machines;
use loft_microsandbox::protocol::NewMachine;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (what, id) = (args[1].as_str(), args[2].as_str());
    let home = PathBuf::from(std::env::var("MSB_HOME").unwrap());
    let machines = Machines::new(Microsandbox::default(), home.as_path().into(), None).await.unwrap();
    let name = format!("loft-{id}");
    let start = Instant::now();
    match what {
        "create" => {
            let new = NewMachine {
                id: id.parse().unwrap(),
                image: args[3].clone(),
                access: None,
                cpus: 2,
                memory_mb: 4096,
                disk_mb: Some(32 * 1024),
                idle_seconds: 86400,
            };
            machines.create(&new).await.unwrap();
        }
        "old" => {
            machines.library.pause(&name).await.unwrap();
            println!("   paused after {:.1} s", start.elapsed().as_secs_f64());
            let file = home.join("asleep").join(format!("{name}.msb"));
            machines.library.save(&name, &file).await.unwrap();
            machines.library.destroy(&name).await.unwrap();
        }
        "new" => println!("   {:?}", machines.sleep(&id.parse().unwrap()).await.unwrap()),
        "wake" => machines.wake(&id.parse().unwrap()).await.unwrap(),
        _ => panic!("{what}"),
    }
    println!("   {what} {id}: {:.1} s", start.elapsed().as_secs_f64());
}
