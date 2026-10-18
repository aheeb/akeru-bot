import * as Schema from "effect/Schema";

type JsonSchema = Record<string, unknown>;
const isJsonObject = (value: unknown): value is JsonSchema =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Providers want a tool's input to be one object. A union of action structs
 * becomes one object whose `action` lists every action and whose other fields
 * are optional; the server still validates the exact union.
 */
export function flattenObjectUnionJsonSchema(schema: JsonSchema): JsonSchema {
  const branches = Array.isArray(schema.anyOf) ? schema.anyOf.filter(isJsonObject) : [];
  // An empty struct encodes as "any object or array"; a tool without inputs takes `{}`.
  if (
    branches.length === 2 &&
    branches.some((branch) => branch.type === "array") &&
    branches.some((branch) => branch.type === "object" && branch.properties === undefined)
  ) {
    return { type: "object", properties: {}, additionalProperties: false };
  }
  if (branches.length < 2 || !branches.every((branch) => branch.type === "object")) return schema;
  const properties: Record<string, JsonSchema> = {};
  let required: ReadonlyArray<string> | undefined;
  for (const branch of branches) {
    const branchProperties = isJsonObject(branch.properties) ? branch.properties : {};
    for (const [key, property] of Object.entries(branchProperties)) {
      if (!isJsonObject(property)) continue;
      const existing = properties[key];
      properties[key] =
        existing && Array.isArray(existing.enum) && Array.isArray(property.enum)
          ? { ...existing, enum: [...new Set([...existing.enum, ...property.enum])] }
          : (existing ?? property);
    }
    const branchRequired = Array.isArray(branch.required)
      ? branch.required.filter((key): key is string => typeof key === "string")
      : [];
    required = required ? required.filter((key) => branchRequired.includes(key)) : branchRequired;
  }
  const { anyOf: _anyOf, ...rest } = schema;
  return {
    ...rest,
    type: "object",
    properties,
    required: required ?? [],
    additionalProperties: false,
  };
}

/** A provider-ready JSON Schema for an Effect schema. */
export function akeruToolJsonSchema(schema: Schema.Top): JsonSchema {
  const standard = Schema.toStandardJSONSchemaV1(schema as Schema.Codec<unknown>);
  return flattenObjectUnionJsonSchema(
    standard["~standard"].jsonSchema.input({ target: "draft-07" }) as JsonSchema,
  );
}
