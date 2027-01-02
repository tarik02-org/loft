//! Not for master.
#![allow(clippy::unwrap_used)]

use std::path::PathBuf;
use std::time::Instant;

use loft_microsandbox::library::Microsandbox;
use loft_microsandbox::machines::Machines;
use loft_microsandbox::protocol::NewMachine;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let what = args[1].as_str();
    //NEW if what == "compresses" { println!("   {}: {}", args[2], loft_microsandbox::system::compresses(std::path::Path::new(&args[2]))); return; }
    let home = PathBuf::from(std::env::var("MSB_HOME").unwrap());
    let machines = Machines::new(Microsandbox::default(), home.as_path().into(), None).await.unwrap();
    let id = args[2].parse().unwrap();
    let start = Instant::now();
    match what {
        "create" => {
            let new = NewMachine {
                id,
                image: args[3].clone(),
                access: None,
                cpus: 2,
                memory_mb: 2048,
                disk_mb: Some(16 * 1024),
                idle_seconds: 86400,
            };
            machines.create(&new).await.unwrap();
        }
        "sleep" => println!("   {:?}", machines.sleep(&id).await.unwrap()),
        "wake" => machines.wake(&id).await.unwrap(),
        "look" => {
            println!("   takes {}", machines.takes(&id));
            //NEW println!("   to wake {:?}", machines.to_wake(&id));
        }
        _ => panic!("{what}"),
    }
    println!("   {what}: {:.1} s", start.elapsed().as_secs_f64());
}
