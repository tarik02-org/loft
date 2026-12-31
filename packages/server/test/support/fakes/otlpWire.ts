import * as Hex from "effect/encoding/Hex";
import * as ProtobufReader from "effect/protobuf/ProtobufReader";

/** A field of a message: its name in OTLP's JSON, what is in it, and whether there may be several. */
interface Field {
  readonly name: string;
  readonly type: "text" | "id" | "int" | "fixed" | "double" | "bool" | Message;
  readonly many?: boolean;
}
/** Read from the protocol's `.proto` files, by number. What is not here is skipped. */
type Message = () => Readonly<Record<number, Field>>;

const Value: Message = () => ({
  1: { name: "stringValue", type: "text" },
  2: { name: "boolValue", type: "bool" },
  3: { name: "intValue", type: "int" },
  4: { name: "doubleValue", type: "double" },
  5: { name: "arrayValue", type: () => ({ 1: { name: "values", type: Value, many: true } }) },
});
const attributes = {
  name: "attributes",
  type: () => ({ 1: { name: "key", type: "text" }, 2: { name: "value", type: Value } }) as const,
  many: true,
} as const;
const resource = { name: "resource", type: () => ({ 1: attributes }) } as const;

const Logs: Message = () => ({
  1: {
    name: "resourceLogs",
    many: true,
    type: () => ({
      1: resource,
      2: {
        name: "scopeLogs",
        many: true,
        type: () => ({
          2: {
            name: "logRecords",
            many: true,
            type: () => ({
              1: { name: "timeUnixNano", type: "fixed" },
              2: { name: "severityNumber", type: "int" },
              3: { name: "severityText", type: "text" },
              5: { name: "body", type: Value },
              6: attributes,
              9: { name: "traceId", type: "id" },
              10: { name: "spanId", type: "id" },
            }),
          },
        }),
      },
    }),
  },
});

const Traces: Message = () => ({
  1: {
    name: "resourceSpans",
    many: true,
    type: () => ({
      1: resource,
      2: {
        name: "scopeSpans",
        many: true,
        type: () => ({
          2: {
            name: "spans",
            many: true,
            type: () => ({
              1: { name: "traceId", type: "id" },
              2: { name: "spanId", type: "id" },
              4: { name: "parentSpanId", type: "id" },
              5: { name: "name", type: "text" },
              6: { name: "kind", type: "int" },
              7: { name: "startTimeUnixNano", type: "fixed" },
              8: { name: "endTimeUnixNano", type: "fixed" },
              9: attributes,
              15: {
                name: "status",
                type: () => ({ 2: { name: "message", type: "text" }, 3: { name: "code", type: "int" } }),
              },
            }),
          },
        }),
      },
    }),
  },
});

const points = (value: Readonly<Record<number, Field>>) =>
  ({ name: "dataPoints", many: true, type: () => value }) as const;
const Metrics: Message = () => ({
  1: {
    name: "resourceMetrics",
    many: true,
    type: () => ({
      1: resource,
      2: {
        name: "scopeMetrics",
        many: true,
        type: () => ({
          2: {
            name: "metrics",
            many: true,
            type: () => ({
              1: { name: "name", type: "text" },
              3: { name: "unit", type: "text" },
              5: {
                name: "gauge",
                type: () => ({ 1: points({ 4: { name: "asDouble", type: "double" }, 7: attributes }) }),
              },
              7: {
                name: "sum",
                type: () => ({ 1: points({ 4: { name: "asDouble", type: "double" }, 7: attributes }) }),
              },
              9: {
                name: "histogram",
                type: () => ({
                  1: points({
                    4: { name: "count", type: "fixed" },
                    5: { name: "sum", type: "double" },
                    9: attributes,
                  }),
                }),
              },
            }),
          },
        }),
      },
    }),
  },
});

export const MESSAGES = { logs: Logs, traces: Traces, metrics: Metrics };

const valueOf = (type: Field["type"], reader: ProtobufReader.ProtobufReader): unknown => {
  switch (type) {
    case "text":
      return reader.string();
    case "id":
      return Hex.encode(reader.bytesView());
    case "int":
      return reader.int64Number();
    case "fixed":
      return String(reader.fixed64());
    case "double":
      return reader.double();
    case "bool":
      return reader.bool();
    default:
      return messageIn(type, reader.delimited());
  }
};
const messageIn = (message: Message, reader: ProtobufReader.ProtobufReader) => {
  const fields = message();
  const found: Record<string, unknown> = {};
  while (!reader.isDone()) {
    const tag = reader.tag();
    const field = fields[ProtobufReader.fieldNumber(tag)];
    if (field === undefined) {
      reader.skip(tag);
    } else {
      const value = valueOf(field.type, reader);
      const before = found[field.name];
      found[field.name] = field.many === true ? [...(Array.isArray(before) ? before : []), value] : value;
    }
  }
  return found;
};

/** Protocol buffers as the same message in OTLP's JSON. It throws at what is none. */
export const decodeWire = (message: Message, bytes: Uint8Array) => messageIn(message, ProtobufReader.make(bytes));
