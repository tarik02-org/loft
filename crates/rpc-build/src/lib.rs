//! For a `build.rs`. The document is written by `plugins/microsandbox/scripts/protocol.ts`.

use std::collections::BTreeMap;
use std::error::Error;
use std::path::Path;
use std::{env, fs};

use heck::{ToSnakeCase, ToUpperCamelCase};
use proc_macro2::TokenStream;
use quote::{format_ident, quote};
use schemars::Schema;
use serde::Deserialize;
use serde_json::json;
use typify::{TypeId, TypeSpace, TypeSpaceSettings};

#[derive(Deserialize)]
struct Document {
    properties: BTreeMap<String, Method>,
    definitions: BTreeMap<String, Schema>,
}

#[derive(Deserialize)]
struct Method {
    properties: Parts,
}

#[derive(Deserialize)]
struct Parts {
    params: Schema,
    /// Of a call that is no stream.
    success: Option<Schema>,
    /// Of a stream.
    item: Option<Schema>,
    error: Schema,
}

/// Writes `protocol.rs` into `OUT_DIR`: the types, the trait `Rpcs` with a method for each call, and `answer`, which
/// leads calls to them.
pub fn generate(document: &str) -> Result<(), Box<dyn Error>> {
    println!("cargo::rerun-if-changed={document}");
    let document: Document = serde_json::from_str(&fs::read_to_string(document)?)?;

    let mut settings = TypeSpaceSettings::default();
    // JSON has no word for them, so the document only has their name.
    settings.with_replacement("Bytes", "loft_rpc::Bytes", std::iter::empty());
    settings.with_replacement("Secret", "loft_rpc::Secret", std::iter::empty());
    let mut types = TypeSpace::new(&settings);
    // Typify still takes schemars 0.8 schemas. Pass the original JSON across that boundary.
    let definitions = document
        .definitions
        .into_iter()
        .map(|(name, schema)| serde_json::from_value(schema.into()).map(|schema| (name, schema)))
        .collect::<Result<Vec<_>, _>>()?;
    types.add_ref_types(definitions)?;

    let mut calls = Vec::new();
    for (name, Method { properties: parts }) in document.properties {
        let mut add = |part: &str, schema: Schema| -> Result<TypeId, Box<dyn Error>> {
            let name = format!("{}{part}", name.to_upper_camel_case());
            Ok(types.add_type_with_name(&serde_json::from_value(schema.into())?, Some(name))?)
        };
        let params = if parts.params.as_value() == &json!({ "type": "null" }) {
            None
        } else {
            Some(add("Params", parts.params)?)
        };
        let error = add("Error", parts.error)?;
        let success = parts.success.map(|success| add("Success", success)).transpose()?;
        let item = parts.item.map(|item| add("Item", item)).transpose()?;
        calls.push((name, params, error, success, item));
    }

    let types = types.to_typespace()?;
    let ident = |id: TypeId| types.get_type(&id).ident();
    let mut methods = TokenStream::new();
    let mut arms = TokenStream::new();
    for (name, params, error, success, item) in calls {
        let method = format_ident!("{}", name.to_snake_case());
        let error = ident(error);
        let success = success.map_or(quote!(()), ident);
        let (taken, given) = if params.is_some() {
            (quote!(params), quote!(params,))
        } else {
            (quote!(()), quote!())
        };
        let params = params.map(ident).map(|params| quote!(params: #params,));
        arms.extend(if item.is_some() {
            quote!(#name => call.stream(|#taken, items| rpcs.#method(#given items)).await,)
        } else {
            quote!(#name => call.plain(|#taken| rpcs.#method(#given)).await,)
        });
        let items = item.map(ident).map(|item| quote!(items: loft_rpc::Items<#item>,));
        methods.extend(quote! {
            fn #method(&self, #params #items) -> impl Future<Output = Result<#success, #error>> + Send;
        });
    }

    let types = types.to_codespace().into_stream();
    let code = quote! {
        #types

        pub trait Rpcs: Send + Sync + 'static {
            #methods
        }

        pub async fn answer<R: Rpcs>(rpcs: std::sync::Arc<R>, call: loft_rpc::Call) -> loft_rpc::Exit {
            match call.method() {
                #arms
                _ => call.unknown(),
            }
        }
    };
    fs::write(Path::new(&env::var("OUT_DIR")?).join("protocol.rs"), code.to_string())?;
    Ok(())
}
