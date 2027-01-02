pub mod answers;
pub mod calls;
pub mod folders;
pub mod given;
pub mod library;
pub mod machines;
pub mod packed;
pub mod runtime;
pub mod system;
pub mod update;
pub mod window;

/// What Loft asks of this program, made of `ProgramRpcs` of the plugin microsandbox.
pub mod protocol {
    include!(concat!(env!("OUT_DIR"), "/protocol.rs"));

    impl MachineProblemEncoded {
        pub fn new(reason: Reason, detail: impl ToString) -> Self {
            Self {
                reason,
                detail: detail.to_string(),
                tag: MachineProblemEncodedTag::MachineProblem,
            }
        }
    }
}
