// src/index.ts
import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// ../../AppData/Local/DSH Desktop Rust/resources/app/node_modules/@deepseek-ai/cosmokit/lib/index.js
function isNullable(value) {
  return value === null || value === void 0;
}
function isPlainObject(data) {
  return data && typeof data === "object" && !Array.isArray(data);
}
function filterKeys(object, filter) {
  return Object.fromEntries(Object.entries(object).filter(([key, value]) => filter(key, value)));
}
function mapValues(object, transform) {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, transform(value, key)]));
}
function pick(source, keys, forced) {
  if (!keys) return { ...source };
  const result = {};
  for (const key of keys) if (forced || source[key] !== void 0) result[key] = source[key];
  return result;
}
var write = /* @__PURE__ */ Symbol.for("cosmokit.volatile.write");
function snapshot(value, ancestors = /* @__PURE__ */ new Set()) {
  if (typeof value === "function") throw new TypeError("volatile config cannot contain functions");
  if (value === null || typeof value !== "object") return value;
  if (ancestors.has(value)) throw new TypeError("volatile config cannot contain cycles");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) return Object.freeze(value.map((item) => snapshot(item, ancestors)));
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new TypeError("volatile config objects must be plain objects or arrays");
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, item]) => [key, snapshot(item, ancestors)])));
  } finally {
    ancestors.delete(value);
  }
}
function createVolatile(value) {
  let current = snapshot(value);
  return Object.freeze({
    get: () => current,
    [write]: (value2) => {
      current = value2;
    }
  });
}
function isVolatile(value) {
  return typeof value === "object" && value !== null && write in value;
}
function is(type, value) {
  if (arguments.length === 1) return (value2) => is(type, value2);
  return type in globalThis && value instanceof globalThis[type] || Object.prototype.toString.call(value).slice(8, -1) === type;
}
function isArrayBufferLike(value) {
  return is("ArrayBuffer", value) || is("SharedArrayBuffer", value);
}
function isArrayBufferSource(value) {
  return isArrayBufferLike(value) || ArrayBuffer.isView(value);
}
var Binary;
(function(Binary2) {
  Binary2.is = isArrayBufferLike;
  Binary2.isSource = isArrayBufferSource;
  function fromSource(source) {
    if (ArrayBuffer.isView(source)) return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
    else return source;
  }
  Binary2.fromSource = fromSource;
  function toBase64(source) {
    source = fromSource(source);
    if (typeof Buffer !== "undefined") return Buffer.from(source).toString("base64");
    let binary = "";
    const bytes = new Uint8Array(source);
    for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }
  Binary2.toBase64 = toBase64;
  function fromBase64(source) {
    if (typeof Buffer !== "undefined") return fromSource(Buffer.from(source, "base64"));
    return Uint8Array.from(atob(source), (c) => c.charCodeAt(0));
  }
  Binary2.fromBase64 = fromBase64;
  function toHex(source) {
    source = fromSource(source);
    if (typeof Buffer !== "undefined") return Buffer.from(source).toString("hex");
    return Array.from(new Uint8Array(source), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  Binary2.toHex = toHex;
  function fromHex(source) {
    if (typeof Buffer !== "undefined") return fromSource(Buffer.from(source, "hex"));
    const hex = source.length % 2 === 0 ? source : source.slice(0, source.length - 1);
    const buffer = [];
    for (let i = 0; i < hex.length; i += 2) buffer.push(parseInt(`${hex[i]}${hex[i + 1]}`, 16));
    return Uint8Array.from(buffer).buffer;
  }
  Binary2.fromHex = fromHex;
})(Binary || (Binary = {}));
var base64ToArrayBuffer = Binary.fromBase64;
var arrayBufferToBase64 = Binary.toBase64;
var hexToArrayBuffer = Binary.fromHex;
var arrayBufferToHex = Binary.toHex;
function clone(source, refs = /* @__PURE__ */ new Map()) {
  if (!source || typeof source !== "object") return source;
  if (is("Date", source)) return new Date(source.valueOf());
  if (is("RegExp", source)) return new RegExp(source.source, source.flags);
  if (isArrayBufferLike(source)) return source.slice(0);
  if (ArrayBuffer.isView(source)) return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
  const cached = refs.get(source);
  if (cached) return cached;
  if (Array.isArray(source)) {
    const result2 = [];
    refs.set(source, result2);
    source.forEach((value, index) => {
      result2[index] = Reflect.apply(clone, null, [value, refs]);
    });
    return result2;
  }
  const result = Object.create(Object.getPrototypeOf(source));
  refs.set(source, result);
  for (const key of Reflect.ownKeys(source)) {
    const descriptor = { ...Reflect.getOwnPropertyDescriptor(source, key) };
    if ("value" in descriptor) descriptor.value = Reflect.apply(clone, null, [descriptor.value, refs]);
    Reflect.defineProperty(result, key, descriptor);
  }
  return result;
}
function deepEqual(a, b, strict) {
  const ancestors = /* @__PURE__ */ new Set();
  function compare(a2, b2) {
    if (a2 === b2) return true;
    if (isVolatile(a2) || isVolatile(b2)) return isVolatile(a2) && isVolatile(b2);
    if (!strict && isNullable(a2) && isNullable(b2)) return true;
    if (typeof a2 !== typeof b2 || typeof a2 !== "object" || !a2 || !b2) return false;
    if (ancestors.has(a2)) return false;
    function check(test, then) {
      return test(a2) ? test(b2) ? then(a2, b2) : false : test(b2) ? false : void 0;
    }
    ancestors.add(a2);
    try {
      return check(Array.isArray, (a3, b3) => {
        if (a3.length !== b3.length) return false;
        for (let index = 0; index < a3.length; index++) if (!compare(a3[index], b3[index])) return false;
        return true;
      }) ?? check(is("Date"), (a3, b3) => a3.valueOf() === b3.valueOf()) ?? check(is("URL"), (a3, b3) => a3.href === b3.href) ?? check(is("RegExp"), (a3, b3) => a3.source === b3.source && a3.flags === b3.flags) ?? check(isArrayBufferLike, (a3, b3) => {
        if (a3.byteLength !== b3.byteLength) return false;
        const viewA = new Uint8Array(a3);
        const viewB = new Uint8Array(b3);
        for (let i = 0; i < viewA.length; i++) if (viewA[i] !== viewB[i]) return false;
        return true;
      }) ?? ((!strict || [a2, b2].every((value) => Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) && Object.keys({
        ...a2,
        ...b2
      }).every((key) => compare(a2[key], b2[key])));
    } finally {
      ancestors.delete(a2);
    }
  }
  return compare(a, b);
}
var Time;
(function(Time2) {
  Time2.millisecond = 1;
  Time2.second = 1e3;
  Time2.minute = Time2.second * 60;
  Time2.hour = Time2.minute * 60;
  Time2.day = Time2.hour * 24;
  Time2.week = Time2.day * 7;
  let timezoneOffset = (/* @__PURE__ */ new Date()).getTimezoneOffset();
  function setTimezoneOffset(offset) {
    timezoneOffset = offset;
  }
  Time2.setTimezoneOffset = setTimezoneOffset;
  function getTimezoneOffset() {
    return timezoneOffset;
  }
  Time2.getTimezoneOffset = getTimezoneOffset;
  function getDateNumber(date2 = /* @__PURE__ */ new Date(), offset) {
    if (typeof date2 === "number") date2 = new Date(date2);
    if (offset === void 0) offset = timezoneOffset;
    return Math.floor((date2.valueOf() / Time2.minute - offset) / 1440);
  }
  Time2.getDateNumber = getDateNumber;
  function fromDateNumber(value, offset) {
    const date2 = new Date(value * Time2.day);
    if (offset === void 0) offset = timezoneOffset;
    return new Date(+date2 + offset * Time2.minute);
  }
  Time2.fromDateNumber = fromDateNumber;
  const numeric = /\d+(?:\.\d+)?/.source;
  const timeRegExp = new RegExp(`^${[
    "w(?:eek(?:s)?)?",
    "d(?:ay(?:s)?)?",
    "h(?:our(?:s)?)?",
    "m(?:in(?:ute)?(?:s)?)?",
    "s(?:ec(?:ond)?(?:s)?)?"
  ].map((unit) => `(${numeric}${unit})?`).join("")}$`);
  function parseTime(source) {
    const capture = timeRegExp.exec(source);
    if (!capture) return 0;
    return (parseFloat(capture[1]) * Time2.week || 0) + (parseFloat(capture[2]) * Time2.day || 0) + (parseFloat(capture[3]) * Time2.hour || 0) + (parseFloat(capture[4]) * Time2.minute || 0) + (parseFloat(capture[5]) * Time2.second || 0);
  }
  Time2.parseTime = parseTime;
  function parseDate(date2) {
    const parsed = parseTime(date2);
    if (parsed) date2 = Date.now() + parsed;
    else if (/^\d{1,2}(:\d{1,2}){1,2}$/.test(date2)) date2 = `${(/* @__PURE__ */ new Date()).toLocaleDateString()}-${date2}`;
    else if (/^\d{1,2}-\d{1,2}-\d{1,2}(:\d{1,2}){1,2}$/.test(date2)) date2 = `${(/* @__PURE__ */ new Date()).getFullYear()}-${date2}`;
    return date2 ? new Date(date2) : /* @__PURE__ */ new Date();
  }
  Time2.parseDate = parseDate;
  function format(ms) {
    const abs = Math.abs(ms);
    if (abs >= Time2.day - Time2.hour / 2) return Math.round(ms / Time2.day) + "d";
    else if (abs >= Time2.hour - Time2.minute / 2) return Math.round(ms / Time2.hour) + "h";
    else if (abs >= Time2.minute - Time2.second / 2) return Math.round(ms / Time2.minute) + "m";
    else if (abs >= Time2.second) return Math.round(ms / Time2.second) + "s";
    return ms + "ms";
  }
  Time2.format = format;
  function toDigits(source, length = 2) {
    return source.toString().padStart(length, "0");
  }
  Time2.toDigits = toDigits;
  function template(template2, time = /* @__PURE__ */ new Date()) {
    return template2.replace("yyyy", time.getFullYear().toString()).replace("yy", time.getFullYear().toString().slice(2)).replace("MM", toDigits(time.getMonth() + 1)).replace("dd", toDigits(time.getDate())).replace("hh", toDigits(time.getHours())).replace("mm", toDigits(time.getMinutes())).replace("ss", toDigits(time.getSeconds())).replace("SSS", toDigits(time.getMilliseconds(), 3));
  }
  Time2.template = template;
})(Time || (Time = {}));

// ../../AppData/Local/DSH Desktop Rust/resources/app/node_modules/@deepseek-ai/schemastery/lib/index.mjs
var kSchema = /* @__PURE__ */ Symbol.for("schemastery");
var kValidationError = /* @__PURE__ */ Symbol.for("ValidationError");
globalThis.__schemastery_index__ ??= 0;
globalThis.__schemastery_refs__ = void 0;
var ValidationError = class extends TypeError {
  options;
  name = "ValidationError";
  constructor(message, options) {
    let prefix = "$";
    for (const segment of options.path || []) if (typeof segment === "string") prefix += "." + segment;
    else if (typeof segment === "number") prefix += "[" + segment + "]";
    else if (typeof segment === "symbol") prefix += `[Symbol(${segment.toString()})]`;
    if (prefix.startsWith(".")) prefix = prefix.slice(1);
    super((prefix === "$" ? "" : `${prefix} `) + message);
    this.options = options;
  }
  static is(error) {
    return !!error?.[kValidationError];
  }
};
Object.defineProperty(ValidationError.prototype, kValidationError, { value: true });
var Schema = function(options) {
  const schema = function(data, options2 = {}) {
    return Schema.resolve(data, schema, options2)[0];
  };
  if (options.refs) {
    const refs = mapValues(options.refs, (options2) => new Schema(options2));
    const getRef = (uid) => refs[uid];
    for (const key in refs) {
      const options2 = refs[key];
      options2.sKey = getRef(options2.sKey);
      options2.inner = getRef(options2.inner);
      options2.list = options2.list && options2.list.map(getRef);
      options2.dict = options2.dict && mapValues(options2.dict, getRef);
    }
    return refs[options.uid];
  }
  Object.assign(schema, options);
  if (typeof schema.callback === "string") try {
    schema.callback = new Function("return " + schema.callback)();
  } catch {
  }
  Object.defineProperty(schema, "uid", { value: globalThis.__schemastery_index__++ });
  Object.setPrototypeOf(schema, Schema.prototype);
  schema.meta ||= {};
  schema.toString = schema.toString.bind(schema);
  return schema;
};
Schema.prototype = Object.create(Function.prototype);
Schema.prototype[kSchema] = true;
Object.defineProperty(Schema.prototype, "~standard", { get() {
  return {
    version: 1,
    vendor: "schemastery",
    validate: (value) => {
      try {
        return { value: Schema.resolve(value, this, {})[0] };
      } catch (error) {
        if (ValidationError.is(error)) return { issues: [{
          message: error.message,
          path: error.options.path
        }] };
        throw error;
      }
    }
  };
} });
Schema.ValidationError = ValidationError;
Schema.prototype.toJSON = function toJSON() {
  if (globalThis.__schemastery_refs__) {
    globalThis.__schemastery_refs__[this.uid] ??= JSON.parse(JSON.stringify({ ...this }));
    return this.uid;
  }
  globalThis.__schemastery_refs__ = { [this.uid]: { ...this } };
  globalThis.__schemastery_refs__[this.uid] = JSON.parse(JSON.stringify({ ...this }));
  const result = {
    uid: this.uid,
    refs: globalThis.__schemastery_refs__
  };
  globalThis.__schemastery_refs__ = void 0;
  return result;
};
Schema.prototype.set = function set(key, value) {
  this.dict[key] = value;
  return this;
};
Schema.prototype.push = function push(value) {
  this.list.push(value);
  return this;
};
function mergeDesc(original, messages) {
  const result = typeof original === "string" ? { "": original } : { ...original };
  for (const locale in messages) {
    const value = messages[locale];
    if (value?.$description || value?.$desc) result[locale] = value.$description || value.$desc;
    else if (typeof value === "string") result[locale] = value;
  }
  return result;
}
function getInner(value) {
  return value?.$value ?? value?.$inner;
}
function extractKeys(data) {
  return filterKeys(data ?? {}, (key) => !key.startsWith("$"));
}
Schema.prototype.i18n = function i18n(messages) {
  const schema = Schema(this);
  const desc = mergeDesc(schema.meta.description, messages);
  if (Object.keys(desc).length) schema.meta.description = desc;
  if (schema.dict) schema.dict = mapValues(schema.dict, (inner, key) => {
    return inner.i18n(mapValues(messages, (data) => getInner(data)?.[key] ?? data?.[key]));
  });
  if (schema.list) schema.list = schema.list.map((inner, index) => {
    return inner.i18n(mapValues(messages, (data = {}) => {
      if (Array.isArray(getInner(data))) return getInner(data)[index];
      if (Array.isArray(data)) return data[index];
      return extractKeys(data);
    }));
  });
  if (schema.inner) schema.inner = schema.inner.i18n(mapValues(messages, (data) => {
    if (getInner(data)) return getInner(data);
    return extractKeys(data);
  }));
  if (schema.sKey) schema.sKey = schema.sKey.i18n(mapValues(messages, (data) => data?.$key));
  return schema;
};
Schema.prototype.extra = function extra(key, value) {
  const schema = Schema(this);
  schema.meta = {
    ...schema.meta,
    [key]: value
  };
  return schema;
};
for (const key of [
  "required",
  "disabled",
  "collapse",
  "hidden",
  "loose"
]) Object.assign(Schema.prototype, { [key](value = true) {
  const schema = Schema(this);
  schema.meta = {
    ...schema.meta,
    [key]: value
  };
  return schema;
} });
Schema.prototype.deprecated = function deprecated() {
  const schema = Schema(this);
  schema.meta.badges ||= [];
  schema.meta.badges.push({
    text: "deprecated",
    type: "danger"
  });
  return schema;
};
Schema.prototype.experimental = function experimental() {
  const schema = Schema(this);
  schema.meta.badges ||= [];
  schema.meta.badges.push({
    text: "experimental",
    type: "warning"
  });
  return schema;
};
Schema.prototype.pattern = function pattern(regexp) {
  const schema = Schema(this);
  const pattern2 = pick(regexp, ["source", "flags"]);
  schema.meta = {
    ...schema.meta,
    pattern: pattern2
  };
  return schema;
};
Schema.prototype.simplify = function simplify(value) {
  if (isVolatile(value)) value = value.get();
  if (deepEqual(value, this.meta.default, this.type === "dict")) return null;
  if (isNullable(value)) return value;
  if (this.type === "object" || this.type === "dict") {
    const result = {};
    for (const key in value) {
      const item = (this.type === "object" ? this.dict[key] : this.inner)?.simplify(value[key]);
      if (this.type === "dict" || !isNullable(item)) result[key] = item;
    }
    if (deepEqual(result, this.meta.default, this.type === "dict")) return null;
    return result;
  } else if (this.type === "array" || this.type === "tuple") {
    const result = [];
    value.forEach((value2, index) => {
      const schema = this.type === "array" ? this.inner : this.list[index];
      const item = schema ? schema.simplify(value2) : value2;
      result.push(item);
    });
    return result;
  } else if (this.type === "intersect") {
    const result = {};
    for (const item of this.list) Object.assign(result, item.simplify(value));
    return result;
  } else if (this.type === "union") for (const schema of this.list) try {
    Schema.resolve(value, schema, {});
    return schema.simplify(value);
  } catch {
  }
  return value;
};
Schema.prototype.toString = function toString(inline) {
  return formatters[this.type]?.(this, inline) ?? `Schema<${this.type}>`;
};
Schema.prototype.role = function role(role, extra2) {
  const schema = Schema(this);
  schema.meta = {
    ...schema.meta,
    role,
    extra: extra2
  };
  return schema;
};
for (const key of [
  "default",
  "link",
  "comment",
  "description",
  "max",
  "min",
  "step"
]) Object.assign(Schema.prototype, { [key](value) {
  const schema = Schema(this);
  schema.meta = {
    ...schema.meta,
    [key]: value
  };
  return schema;
} });
Schema.prototype.volatile = function volatile() {
  if (this.meta.volatile) throw new TypeError("volatile schema is already wrapped");
  return this.extra("volatile", true);
};
var resolvers = {};
var checkedVolatile = /* @__PURE__ */ Symbol("checked-volatile-schema");
function validateVolatileSchema(schema, path = [], blocked = false, seen = /* @__PURE__ */ new Map()) {
  const states = seen.get(schema) ?? /* @__PURE__ */ new Set();
  if (states.has(blocked)) return;
  states.add(blocked);
  seen.set(schema, states);
  if (schema.meta?.volatile && blocked) throw new ValidationError("volatile fields require a fixed object path without an enclosing volatile field", { path });
  const nested = blocked || !!schema.meta?.volatile;
  if (schema.dict) for (const [key, child] of Object.entries(schema.dict)) validateVolatileSchema(child, [...path, key], nested, seen);
  if (schema.sKey) validateVolatileSchema(schema.sKey, [...path, "<key>"], true, seen);
  if (schema.inner && (schema.type !== "lazy" || schema.inner[kSchema])) validateVolatileSchema(schema.inner, [...path, "*"], true, seen);
  if (schema.list) for (let index = 0; index < schema.list.length; index++) validateVolatileSchema(schema.list[index], [...path, String(index)], true, seen);
}
Schema.extend = function extend(type, resolve2) {
  resolvers[type] = resolve2;
};
Schema.resolve = function resolve(data, schema, options = {}, strict = false) {
  if (!schema) return [data];
  if (!options[checkedVolatile]) {
    validateVolatileSchema(schema, options.path);
    options = {
      ...options,
      [checkedVolatile]: true
    };
  }
  if (schema.meta?.volatile) {
    const inner = Schema(schema);
    inner.meta = {
      ...schema.meta,
      volatile: false
    };
    const [value, adapted] = Schema.resolve(data, inner, options, strict);
    try {
      return [createVolatile(value), adapted];
    } catch (error) {
      throw new ValidationError(error instanceof Error ? error.message : String(error), options);
    }
  }
  if (options.ignore?.(data, schema)) return [data];
  if (isNullable(data) && schema.type !== "lazy") {
    if (schema.meta.required) throw new ValidationError(`missing required value`, options);
    let current = schema;
    let fallback = schema.meta.default;
    while (current?.type === "intersect" && isNullable(fallback)) {
      current = current.list[0];
      fallback = current?.meta.default;
    }
    if (isNullable(fallback)) return [data];
    data = clone(fallback);
  }
  const callback = resolvers[schema.type];
  if (!callback) throw new ValidationError(`unsupported type "${schema.type}"`, options);
  try {
    return callback(data, schema, options, strict);
  } catch (error) {
    if (!schema.meta.loose) throw error;
    return [schema.meta.default];
  }
};
Schema.from = function from(source) {
  if (isNullable(source)) return Schema.any();
  else if ([
    "string",
    "number",
    "boolean"
  ].includes(typeof source)) return Schema.const(source).required();
  else if (source[kSchema]) return source;
  else if (typeof source === "function") switch (source) {
    case String:
      return Schema.string().required();
    case Number:
      return Schema.number().required();
    case Boolean:
      return Schema.boolean().required();
    case Function:
      return Schema.function().required();
    default:
      return Schema.is(source).required();
  }
  else throw new TypeError(`cannot infer schema from ${source}`);
};
Schema.lazy = function lazy(builder) {
  const toJSON2 = () => {
    if (!schema.inner[kSchema]) {
      schema.inner = schema.builder();
      schema.inner.meta = {
        ...schema.meta,
        ...schema.inner.meta
      };
    }
    return schema.inner.toJSON();
  };
  const schema = new Schema({
    type: "lazy",
    builder,
    inner: { toJSON: toJSON2 }
  });
  return schema;
};
Schema.natural = function natural() {
  return Schema.number().step(1).min(0);
};
Schema.percent = function percent() {
  return Schema.number().step(0.01).min(0).max(1).role("slider");
};
Schema.date = function date() {
  return Schema.union([Schema.is(Date), Schema.transform(Schema.string().role("datetime"), (value, options) => {
    const date2 = new Date(value);
    if (isNaN(+date2)) throw new ValidationError(`invalid date "${value}"`, options);
    return date2;
  }, true)]);
};
Schema.regExp = function regExp(flag = "") {
  return Schema.union([Schema.is(RegExp), Schema.transform(Schema.string().role("regexp", { flag }), (value, options) => {
    try {
      return new RegExp(value, flag);
    } catch (e) {
      throw new ValidationError(e.message, options);
    }
  }, true)]);
};
Schema.arrayBuffer = function arrayBuffer(encoding) {
  return Schema.union([
    Schema.is(ArrayBuffer),
    Schema.is(SharedArrayBuffer),
    Schema.transform(Schema.any(), (value, options) => {
      if (Binary.isSource(value)) return Binary.fromSource(value);
      throw new ValidationError(`expected ArrayBufferSource but got ${value}`, options);
    }, true),
    ...encoding ? [Schema.transform(Schema.string(), (value, options) => {
      try {
        return encoding === "base64" ? Binary.fromBase64(value) : Binary.fromHex(value);
      } catch (e) {
        throw new ValidationError(e.message, options);
      }
    }, true)] : []
  ]);
};
Schema.extend("lazy", (data, schema, options, strict) => {
  if (!schema.inner[kSchema]) {
    schema.inner = schema.builder();
    schema.inner.meta = {
      ...schema.meta,
      ...schema.inner.meta
    };
    validateVolatileSchema(schema.inner, options.path, true);
  }
  return Schema.resolve(data, schema.inner, options, strict);
});
Schema.extend("any", (data) => {
  return [data];
});
Schema.extend("never", (data, _, options) => {
  throw new ValidationError(`expected nullable but got ${data}`, options);
});
Schema.extend("const", (data, { value }, options) => {
  if (deepEqual(data, value)) return [value];
  throw new ValidationError(`expected ${value} but got ${data}`, options);
});
function checkWithinRange(data, meta, description, options, skipMin = false) {
  const { max = Infinity, min = -Infinity } = meta;
  if (data > max) throw new ValidationError(`expected ${description} <= ${max} but got ${data}`, options);
  if (data < min && !skipMin) throw new ValidationError(`expected ${description} >= ${min} but got ${data}`, options);
}
Schema.extend("string", (data, { meta }, options) => {
  if (typeof data !== "string") throw new ValidationError(`expected string but got ${data}`, options);
  if (meta.pattern) {
    const regexp = new RegExp(meta.pattern.source, meta.pattern.flags);
    if (!regexp.test(data)) throw new ValidationError(`expect string to match regexp ${regexp}`, options);
  }
  checkWithinRange(data.length, meta, "string length", options);
  return [data];
});
function decimalShift(data, digits) {
  const str = data.toString();
  if (str.includes("e")) return data * Math.pow(10, digits);
  const index = str.indexOf(".");
  if (index === -1) return data * Math.pow(10, digits);
  const frac = str.slice(index + 1);
  const integer = str.slice(0, index);
  if (frac.length <= digits) return +(integer + frac.padEnd(digits, "0"));
  return +(integer + frac.slice(0, digits) + "." + frac.slice(digits));
}
function isMultipleOf(data, min, step) {
  step = Math.abs(step);
  if (!/^\d+\.\d+$/.test(step.toString())) return (data - min) % step === 0;
  const index = step.toString().indexOf(".");
  const digits = step.toString().slice(index + 1).length;
  return Math.abs(decimalShift(data, digits) - decimalShift(min, digits)) % decimalShift(step, digits) === 0;
}
Schema.extend("number", (data, { meta }, options) => {
  if (typeof data !== "number") throw new ValidationError(`expected number but got ${data}`, options);
  checkWithinRange(data, meta, "number", options);
  const { step } = meta;
  if (step && !isMultipleOf(data, meta.min ?? 0, step)) throw new ValidationError(`expected number multiple of ${step} but got ${data}`, options);
  return [data];
});
Schema.extend("boolean", (data, _, options) => {
  if (typeof data === "boolean") return [data];
  throw new ValidationError(`expected boolean but got ${data}`, options);
});
Schema.extend("bitset", (data, { bits, meta }, options) => {
  let value = 0, keys = [];
  if (typeof data === "number") {
    value = data;
    for (const key in bits) if (data & bits[key]) keys.push(key);
  } else if (Array.isArray(data)) {
    keys = data;
    for (const key of keys) {
      if (typeof key !== "string") throw new ValidationError(`expected string but got ${key}`, options);
      if (key in bits) value |= bits[key];
    }
  } else throw new ValidationError(`expected number or array but got ${data}`, options);
  if (value === meta.default) return [value];
  return [value, keys];
});
Schema.extend("function", (data, _, options) => {
  if (typeof data === "function") return [data];
  throw new ValidationError(`expected function but got ${data}`, options);
});
Schema.extend("is", (data, { constructor }, options) => {
  if (typeof constructor === "function") {
    if (data instanceof constructor) return [data];
    throw new ValidationError(`expected ${constructor.name} but got ${data}`, options);
  } else {
    if (isNullable(data)) throw new ValidationError(`expected ${constructor} but got ${data}`, options);
    let prototype = Object.getPrototypeOf(data);
    while (prototype) {
      if (prototype.constructor?.name === constructor) return [data];
      prototype = Object.getPrototypeOf(prototype);
    }
    throw new ValidationError(`expected ${constructor} but got ${data}`, options);
  }
});
function property(data, key, schema, options) {
  try {
    const [value, adapted] = Schema.resolve(data[key], schema, {
      ...options,
      path: [...options.path || [], key]
    });
    if (adapted !== void 0) data[key] = adapted;
    return value;
  } catch (e) {
    if (!options?.autofix) throw e;
    delete data[key];
    return schema.meta.volatile ? createVolatile(schema.meta.default) : schema.meta.default;
  }
}
Schema.extend("array", (data, { inner, meta }, options) => {
  if (!Array.isArray(data)) throw new ValidationError(`expected array but got ${data}`, options);
  checkWithinRange(data.length, meta, "array length", options, !isNullable(inner.meta.default));
  return [data.map((_, index) => property(data, index, inner, options))];
});
Schema.extend("dict", (data, { inner, sKey }, options, strict) => {
  if (!isPlainObject(data)) throw new ValidationError(`expected object but got ${data}`, options);
  const result = {};
  for (const key in data) {
    let rKey;
    try {
      rKey = Schema.resolve(key, sKey, options)[0];
    } catch (error) {
      if (strict) continue;
      throw error;
    }
    result[rKey] = property(data, key, inner, options);
    data[rKey] = data[key];
    if (key !== rKey) delete data[key];
  }
  return [result];
});
Schema.extend("tuple", (data, { list }, options, strict) => {
  if (!Array.isArray(data)) throw new ValidationError(`expected array but got ${data}`, options);
  const result = list.map((inner, index) => property(data, index, inner, options));
  if (strict) return [result];
  result.push(...data.slice(list.length));
  return [result];
});
function merge(result, data) {
  for (const key in data) {
    if (key in result) continue;
    result[key] = data[key];
  }
}
Schema.extend("object", (data, { dict }, options, strict) => {
  if (!isPlainObject(data)) throw new ValidationError(`expected object but got ${data}`, options);
  const result = {};
  for (const key in dict) {
    const value = property(data, key, dict[key], options);
    if (!isNullable(value) || key in data) result[key] = value;
  }
  if (!strict) merge(result, data);
  return [result];
});
Schema.extend("union", (data, { list, toString: toString2 }, options, strict) => {
  const messages = [];
  for (const inner of list) try {
    return Schema.resolve(data, inner, options, strict);
  } catch (error) {
    messages.push(error);
  }
  throw new ValidationError(`expected ${toString2()} but got ${JSON.stringify(data)}`, options);
});
Schema.extend("intersect", (data, { list, toString: toString2 }, options, strict) => {
  if (!list.length) return [data];
  let result;
  for (const inner of list) {
    const value = Schema.resolve(data, inner, options, true)[0];
    if (isNullable(value)) continue;
    if (isNullable(result)) result = value;
    else if (typeof result !== typeof value) throw new ValidationError(`expected ${toString2()} but got ${JSON.stringify(data)}`, options);
    else if (typeof value === "object") merge(result ??= {}, value);
    else if (result !== value) throw new ValidationError(`expected ${toString2()} but got ${JSON.stringify(data)}`, options);
  }
  if (!strict && isPlainObject(data)) merge(result, data);
  return [result];
});
Schema.extend("transform", (data, { inner, callback, preserve }, options) => {
  const [result, adapted = data] = Schema.resolve(data, inner, options, true);
  if (preserve) return [callback(result)];
  else return [callback(result), callback(adapted)];
});
var formatters = {};
function defineMethod(name2, keys, format) {
  formatters[name2] = format;
  Object.assign(Schema, { [name2](...args) {
    const schema = new Schema({ type: name2 });
    keys.forEach((key, index) => {
      switch (key) {
        case "sKey":
          schema.sKey = args[index] ?? Schema.string();
          break;
        case "inner":
          schema.inner = Schema.from(args[index]);
          break;
        case "list":
          schema.list = args[index].map(Schema.from);
          break;
        case "dict":
          schema.dict = mapValues(args[index], Schema.from);
          break;
        case "bits":
          schema.bits = {};
          for (const key2 in args[index]) {
            if (typeof args[index][key2] !== "number") continue;
            schema.bits[key2] = args[index][key2];
          }
          break;
        case "callback": {
          const callback = schema.callback = args[index];
          callback["toJSON"] ||= () => callback.toString();
          break;
        }
        case "constructor": {
          const constructor = schema.constructor = args[index];
          if (typeof constructor === "function") constructor["toJSON"] ||= () => constructor["name"];
          break;
        }
        default:
          schema[key] = args[index];
      }
    });
    if (name2 === "object" || name2 === "dict") schema.meta.default = {};
    else if (name2 === "array" || name2 === "tuple") schema.meta.default = [];
    else if (name2 === "bitset") schema.meta.default = 0;
    return schema;
  } });
}
defineMethod("is", ["constructor"], ({ constructor }) => {
  if (typeof constructor === "function") return constructor.name;
  else return constructor;
});
defineMethod("any", [], () => "any");
defineMethod("never", [], () => "never");
defineMethod("const", ["value"], ({ value }) => typeof value === "string" ? JSON.stringify(value) : value);
defineMethod("string", [], () => "string");
defineMethod("number", [], () => "number");
defineMethod("boolean", [], () => "boolean");
defineMethod("bitset", ["bits"], () => "bitset");
defineMethod("function", [], () => "function");
defineMethod("array", ["inner"], ({ inner }) => `${inner.toString(true)}[]`);
defineMethod("dict", ["inner", "sKey"], ({ inner, sKey }) => `{ [key: ${sKey.toString()}]: ${inner.toString()} }`);
defineMethod("tuple", ["list"], ({ list }) => `[${list.map((inner) => inner.toString()).join(", ")}]`);
defineMethod("object", ["dict"], ({ dict }) => {
  if (Object.keys(dict).length === 0) return "{}";
  return `{ ${Object.entries(dict).map(([key, inner]) => {
    return `${key}${inner.meta.required ? "" : "?"}: ${inner.toString()}`;
  }).join(", ")} }`;
});
defineMethod("union", ["list"], ({ list }, inline) => {
  const result = list.map(({ toString: format }) => format()).join(" | ");
  return inline ? `(${result})` : result;
});
defineMethod("intersect", ["list"], ({ list }) => {
  return `${list.map((inner) => inner.toString(true)).join(" & ")}`;
});
defineMethod("transform", [
  "inner",
  "callback",
  "preserve"
], ({ inner }, isInner) => inner.toString(isInner));

// src/index.ts
var name = "dsh-llm-retry-settings";
var z = (() => {
  try {
    const req = createRequire(import.meta.url);
    const live = req("@deepseek-ai/schemastery");
    const cand = live?.default ?? live;
    if (cand && typeof cand.object === "function" && typeof cand.string === "function") return cand;
  } catch {
  }
  return Schema;
})();
var vol = (f) => typeof f.volatile === "function" ? f.volatile() : f;
var VOLATILE_WRITE = /* @__PURE__ */ Symbol.for("cosmokit.volatile.write");
var unvol = (v) => v && typeof v === "object" && VOLATILE_WRITE in v && typeof v.get === "function" ? v.get() : v;
var DIAG_TAG = (() => {
  try {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"));
    if (pkg && typeof pkg.version === "string" && pkg.version !== "") return "v" + pkg.version;
  } catch {
  }
  return "v0.1.16";
})();
var DIAG_MAX_BYTES = 256 * 1024;
var LOG_DIR = (() => {
  const home = process.env.DSH_HOME && process.env.DSH_HOME.trim() !== "" ? process.env.DSH_HOME.trim() : join(homedir(), ".dsh");
  return join(home, "logs", "dsh-llm-retry-settings");
})();
var LOG_FILE = join(LOG_DIR, "host.log");
var EVENTS_FILE = join(LOG_DIR, "events.jsonl");
var EVENTS_MAX_BYTES = 512 * 1024;
var eventsBytes = -1;
var DIAG_DEDUPE_MS = 5e3;
var diagBytes = -1;
var diagLastMessage = "";
var diagLastAt = 0;
var diagSuppressed = 0;
var diagActive = true;
var diagDropped = 0;
function setDiagActive(active) {
  if (active === diagActive) return;
  diagActive = active;
  if (active && diagDropped > 0) {
    const dropped = diagDropped;
    diagDropped = 0;
    diagLastMessage = "";
    diag(`\uFF08\u529F\u80FD\u91CD\u65B0\u5F00\u542F\uFF1A\u6B64\u524D\u5173\u95ED\u671F\u95F4\u7701\u7565\u4E86 ${dropped} \u884C\u8BCA\u65AD\uFF09`);
  }
}
var logDirReady = false;
function ensureLogDir() {
  if (logDirReady) return;
  mkdirSync(LOG_DIR, { recursive: true });
  logDirReady = true;
}
function readLogTail(maxLines) {
  let fd;
  try {
    fd = openSync(LOG_FILE, "r");
    let pos = fstatSync(fd).size;
    const chunks = [];
    let inLine = false;
    let lines = 0;
    while (pos > 0 && lines < maxLines) {
      const len = Math.min(8192, pos);
      pos -= len;
      const chunk = Buffer.allocUnsafe(len);
      const read = readSync(fd, chunk, 0, len, pos);
      let start = 0;
      for (let i = read - 1; i >= 0; i -= 1) {
        if (chunk[i] === 10 && inLine) {
          lines += 1;
          if (lines === maxLines) {
            start = i + 1;
            break;
          }
        }
        inLine = chunk[i] !== 10;
      }
      chunks.push(chunk.subarray(start, read));
    }
    return Buffer.concat(chunks.reverse()).toString("utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  } finally {
    if (fd !== void 0) closeSync(fd);
  }
}
function diag(message) {
  if (!diagActive) {
    diagDropped += 1;
    return;
  }
  const now = Date.now();
  if (message === diagLastMessage && now - diagLastAt < DIAG_DEDUPE_MS) {
    diagSuppressed += 1;
    return;
  }
  const note = diagSuppressed > 0 ? `\uFF08${diagSuppressed} \u6B21\u91CD\u590D\u5DF2\u7701\u7565\uFF09` : "";
  diagSuppressed = 0;
  diagLastMessage = message;
  diagLastAt = now;
  try {
    ensureLogDir();
    const line = `${(/* @__PURE__ */ new Date()).toISOString()} ${note}${message}
`;
    const bytes = Buffer.byteLength(line);
    if (diagBytes < 0) {
      try {
        diagBytes = statSync(LOG_FILE).size;
      } catch {
        diagBytes = 0;
      }
    }
    if (diagBytes > DIAG_MAX_BYTES) {
      writeFileSync(LOG_FILE, line);
      diagBytes = bytes;
      return;
    }
    appendFileSync(LOG_FILE, line);
    diagBytes += bytes;
  } catch {
    logDirReady = false;
  }
}
var summaryOf = (cfg) => `enabled=${cfg.enabled} codes=${cfg.retryableCodes.length} maxRetries=${cfg.maxRetries} backoff=${cfg.initialDelayMs}~${cfg.maxDelayMs}ms jitter=${cfg.jitterRatio} autoContinue=${cfg.autoContinue} maxContinuations=${cfg.maxContinuations} continueOnError=${cfg.continueOnError} overrides=${cfg.overrides.length}`;
var STATS_PATH = "/dsh-llm-retry-settings/stats";
var LOG_ROUTE_PATH = "/dsh-llm-retry-settings/log";
var RECENT_MAX = 50;
var STATE_MAX = 200;
var stats = {
  startedAt: Date.now(),
  retries: 0,
  continues: 0,
  capped: 0,
  skipped: 0,
  // 用无原型对象当计数桶：键来自 failure code 与 provider id，若撞上 toString / constructor
  // 这类原型成员，`bag[key] ?? 0` 会读到原型函数并拼出垃圾值（`__proto__` 则赋值被忽略、
  // 计数静默丢失）。键空间由适配器 code 与用户配置的 provider 决定，属潜在缺陷。
  byCode: /* @__PURE__ */ Object.create(null),
  byProvider: /* @__PURE__ */ Object.create(null),
  recent: []
};
var bump = (bag, key) => {
  if (key !== "") bag[key] = (bag[key] ?? 0) + 1;
};
var addRecent = (recent, entry) => {
  recent.push(entry);
  if (recent.length > RECENT_MAX) recent.shift();
};
var pushStat = (entry) => {
  addRecent(stats.recent, entry);
  appendEvent(entry);
};
var appendEvent = (entry) => {
  try {
    ensureLogDir();
    const line = `${JSON.stringify(entry)}
`;
    const bytes = Buffer.byteLength(line);
    if (eventsBytes < 0) {
      try {
        eventsBytes = statSync(EVENTS_FILE).size;
      } catch {
        eventsBytes = 0;
      }
    }
    if (eventsBytes > EVENTS_MAX_BYTES) {
      writeFileSync(EVENTS_FILE, line);
      eventCache = void 0;
      eventsBytes = bytes;
      return;
    }
    appendFileSync(EVENTS_FILE, line);
    eventsBytes += bytes;
  } catch {
    logDirReady = false;
  }
};
var emptyLifetime = () => ({
  retries: 0,
  continues: 0,
  capped: 0,
  skipped: 0,
  byCode: /* @__PURE__ */ Object.create(null),
  byProvider: /* @__PURE__ */ Object.create(null),
  since: 0,
  events: 0
});
var eventCache;
function accumulateEvents({ lifetime: value, recent }, text) {
  for (const line of text.split("\n")) {
    if (line === "") continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    addRecent(recent, entry);
    value.events += 1;
    if (typeof entry.t === "number" && (value.since === 0 || entry.t < value.since)) value.since = entry.t;
    if (entry.kind === "retry") {
      value.retries += 1;
      if (entry.code) bump(value.byCode, entry.code);
      if (entry.provider) bump(value.byProvider, entry.provider);
    } else if (entry.kind === "continue") value.continues += 1;
    else if (entry.kind === "cap") value.capped += 1;
    else if (entry.kind === "skip") value.skipped += 1;
  }
}
function readEventStats() {
  let file;
  try {
    file = statSync(EVENTS_FILE);
  } catch {
    eventCache = void 0;
    return { lifetime: emptyLifetime(), recent: stats.recent };
  }
  const { size, mtimeMs } = file;
  if (!eventCache || size < eventCache.offset || size === eventCache.offset && mtimeMs !== eventCache.mtimeMs) {
    eventCache = { offset: 0, mtimeMs, lifetime: emptyLifetime(), recent: [] };
  }
  const cache = eventCache;
  if (size === cache.offset) return cache;
  let fd;
  try {
    fd = openSync(EVENTS_FILE, "r");
    const buf = Buffer.allocUnsafe(size - cache.offset);
    const read = readSync(fd, buf, 0, buf.length, cache.offset);
    const end = buf.subarray(0, read).lastIndexOf(10) + 1;
    if (end > 0) {
      accumulateEvents(cache, buf.toString("utf8", 0, end));
      cache.offset += end;
      cache.mtimeMs = mtimeMs;
    }
    return cache;
  } catch {
    return { lifetime: cache.lifetime, recent: stats.recent };
  } finally {
    try {
      if (fd !== void 0) closeSync(fd);
    } catch {
    }
  }
}
var inboxBusy = (agent) => {
  const inbox = agent?.inbox;
  if (!inbox) return false;
  const size = (arr) => Array.isArray(arr) ? arr.length : 0;
  return size(inbox.nextTurn) > 0 || size(inbox.nextStep) > 0;
};
var TRANSIENT_CONTINUE_CODES = /* @__PURE__ */ new Set([
  "PI_AI_ERROR",
  "TRANSPORT",
  "TIMEOUT",
  "SERVER",
  "EMPTY_RESPONSE",
  "STREAM_CLOSED",
  "MALFORMED_RESPONSE",
  "INVALID_RESPONSE",
  "INVALID_TOOL_ARGUMENTS",
  "PI_AI_NOT_WARMED",
  "UNKNOWN"
]);
var inject = ["settings", "agents", "sessions"];
var NS = "dsh-llm-retry";
var ENTRY_ID = "llm-retry-settings";
var DEFAULT_CONTINUATION_PROMPT = "\u4E0A\u4E00\u6761\u56DE\u590D\u56E0\u8FBE\u5230\u8F93\u51FA token \u4E0A\u9650\u88AB\u622A\u65AD\u3002\u8BF7\u4ECE\u4E2D\u65AD\u5904\u76F4\u63A5\u7EE7\u7EED\u8F93\u51FA\uFF0C\u4E0D\u8981\u91CD\u590D\u5DF2\u7ECF\u8F93\u51FA\u7684\u5185\u5BB9\uFF0C\u4E5F\u4E0D\u8981\u91CD\u65B0\u5F00\u5934\u3002";
var DEFAULT_ERROR_CONTINUATION_PROMPT = "\u4E0A\u4E00\u6761\u56DE\u590D\u56E0\u8BF7\u6C42\u5931\u8D25\uFF08\u81EA\u52A8\u91CD\u8BD5\u5DF2\u8017\u5C3D\uFF09\u800C\u4E2D\u65AD\u3002\u8BF7\u7EE7\u7EED\u5B8C\u6210\u7528\u6237\u4E0A\u4E00\u6761\u8BF7\u6C42\uFF0C\u4E0D\u8981\u91CD\u590D\u5DF2\u7ECF\u8F93\u51FA\u7684\u5185\u5BB9\uFF0C\u4E5F\u4E0D\u8981\u91CD\u65B0\u5F00\u5934\u3002";
var DEFAULT_RETRYABLE_CODES = ["EMPTY_RESPONSE", "INVALID_TOOL_ARGUMENTS", "RATE_LIMIT", "SERVER", "TIMEOUT", "TRANSPORT"];
var OVERRIDE_INHERIT = -1;
var OVERRIDE_MAX_ROWS = 20;
var globCache = /* @__PURE__ */ new Map();
var globMatch = (pattern2, value) => {
  const p = (pattern2 ?? "").trim().toLowerCase();
  if (p === "" || p === "*") return true;
  const v = (value ?? "").toLowerCase();
  if (!p.includes("*")) return p === v;
  let rx = globCache.get(p);
  if (rx === void 0) {
    const escaped = p.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    rx = new RegExp(`^${escaped}$`);
    if (globCache.size > 64) globCache.clear();
    globCache.set(p, rx);
  }
  return rx.test(v);
};
var matchOverride = (rows, provider, model) => rows.find((row) => {
  if (!row) return false;
  const rowModel = (row.model ?? "").trim();
  if (!globMatch(row.provider, provider)) return false;
  if (rowModel === "" || rowModel === "*") return true;
  return model !== "" && globMatch(rowModel, model);
});
var normOverrides = (raw, fallback) => {
  if (!Array.isArray(raw)) return fallback.map((row) => ({ ...row }));
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item;
    const provider = typeof row.provider === "string" ? row.provider.trim() : "";
    const model = typeof row.model === "string" ? row.model.trim() : "";
    if (provider === "" && model === "") continue;
    out.push({
      provider: provider === "" ? "*" : provider,
      model: model === "" ? "*" : model,
      maxRetries: asInt(row.maxRetries, OVERRIDE_INHERIT) ?? OVERRIDE_INHERIT,
      initialDelayMs: asInt(row.initialDelayMs, OVERRIDE_INHERIT) ?? OVERRIDE_INHERIT,
      maxDelayMs: asInt(row.maxDelayMs, OVERRIDE_INHERIT) ?? OVERRIDE_INHERIT,
      jitterRatio: asFloat(row.jitterRatio, OVERRIDE_INHERIT, 1) ?? OVERRIDE_INHERIT
    });
  }
  return out.slice(0, OVERRIDE_MAX_ROWS);
};
var DEFAULTS = {
  enabled: false,
  // 与内核 DEFAULT_MAX_RETRIES 对齐（dsh-llm/lib/index.js:353）：插件启用即整体替换策略，
  // 默认值低一档会让"打开插件"变成"少重试"。
  maxRetries: 5,
  initialDelayMs: 500,
  maxDelayMs: 1e4,
  jitterRatio: 0.1,
  retryableCodes: [...DEFAULT_RETRYABLE_CODES],
  autoContinue: false,
  maxContinuations: 2,
  continuationPrompt: "",
  /** 瞬时错误（重试彻底失败）也自动续写一轮；默认关闭。 */
  continueOnError: false,
  /** 尊重上游 Retry-After 建议（providerRetryAfterMs）；默认开启。 */
  honorProviderRetryAfter: true,
  /** 尊重上游建议时的等待上限，默认 60 秒。 */
  maxProviderRetryAfterMs: 6e4,
  /** provider/model 级策略覆盖；空数组 = 全部沿用全局值。 */
  overrides: [],
  /** 只读：宿主日志绝对路径。0.1.7 configure 分支不再有 base 注入 → 默认值直接给真实路径（卡片 hostStale 判据 = 它非空）。 */
  logPath: LOG_FILE
};
var Config = z.object({
  enabled: vol(z.boolean().default(DEFAULTS.enabled)),
  maxRetries: vol(z.number().step(1).min(0).default(DEFAULTS.maxRetries)),
  initialDelayMs: vol(z.number().min(1).default(DEFAULTS.initialDelayMs)),
  maxDelayMs: vol(z.number().min(1).default(DEFAULTS.maxDelayMs)),
  jitterRatio: vol(z.number().min(0).max(1).default(DEFAULTS.jitterRatio)),
  retryableCodes: vol(z.array(z.string()).default([...DEFAULT_RETRYABLE_CODES])),
  autoContinue: vol(z.boolean().default(DEFAULTS.autoContinue)),
  maxContinuations: vol(z.number().step(1).min(0).default(DEFAULTS.maxContinuations)),
  continuationPrompt: vol(z.string().default(DEFAULTS.continuationPrompt)),
  continueOnError: vol(z.boolean().default(DEFAULTS.continueOnError)),
  honorProviderRetryAfter: vol(z.boolean().default(DEFAULTS.honorProviderRetryAfter)),
  maxProviderRetryAfterMs: vol(z.number().min(1e3).default(DEFAULTS.maxProviderRetryAfterMs)),
  overrides: vol(
    z.array(
      z.object({
        provider: z.string().default("*"),
        model: z.string().default("*"),
        maxRetries: z.number().step(1).min(OVERRIDE_INHERIT).default(OVERRIDE_INHERIT),
        initialDelayMs: z.number().step(1).min(OVERRIDE_INHERIT).default(OVERRIDE_INHERIT),
        maxDelayMs: z.number().step(1).min(OVERRIDE_INHERIT).default(OVERRIDE_INHERIT),
        jitterRatio: z.number().min(OVERRIDE_INHERIT).max(1).default(OVERRIDE_INHERIT)
      })
    ).default([])
  ),
  logPath: vol(z.string().default(DEFAULTS.logPath))
});
var normCodes = (v) => Array.isArray(v) ? v.filter((c) => typeof c === "string" && c.length > 0) : [];
var asBool = (v) => {
  const x = unvol(v);
  return typeof x === "boolean" ? x : void 0;
};
var asInt = (v, min) => {
  const x = unvol(v);
  return typeof x === "number" && Number.isFinite(x) ? Math.max(min, Math.floor(x)) : void 0;
};
var asFloat = (v, min, max) => {
  const x = unvol(v);
  return typeof x === "number" && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : void 0;
};
var DEFAULTS_CONFIG = { ...DEFAULTS, retryableCodes: [...DEFAULTS.retryableCodes] };
function coerceConfig(raw, fallback) {
  const codes = unvol(raw?.retryableCodes);
  const prompt = unvol(raw?.continuationPrompt);
  const overridesRaw = unvol(raw?.overrides);
  const logPath = unvol(raw?.logPath);
  const cfg = {
    enabled: asBool(raw?.enabled) ?? fallback.enabled,
    maxRetries: asInt(raw?.maxRetries, 0) ?? fallback.maxRetries,
    initialDelayMs: asInt(raw?.initialDelayMs, 1) ?? fallback.initialDelayMs,
    maxDelayMs: asInt(raw?.maxDelayMs, 1) ?? fallback.maxDelayMs,
    jitterRatio: asFloat(raw?.jitterRatio, 0, 1) ?? fallback.jitterRatio,
    retryableCodes: Array.isArray(codes) ? normCodes(codes) : [...fallback.retryableCodes],
    autoContinue: asBool(raw?.autoContinue) ?? fallback.autoContinue,
    maxContinuations: asInt(raw?.maxContinuations, 0) ?? fallback.maxContinuations,
    continuationPrompt: typeof prompt === "string" ? prompt : fallback.continuationPrompt,
    continueOnError: asBool(raw?.continueOnError) ?? fallback.continueOnError,
    honorProviderRetryAfter: asBool(raw?.honorProviderRetryAfter) ?? fallback.honorProviderRetryAfter,
    maxProviderRetryAfterMs: asInt(raw?.maxProviderRetryAfterMs, 1e3) ?? fallback.maxProviderRetryAfterMs,
    overrides: normOverrides(overridesRaw, fallback.overrides),
    logPath: typeof logPath === "string" && logPath !== "" ? logPath : fallback.logPath
  };
  if (cfg.initialDelayMs > cfg.maxDelayMs) cfg.initialDelayMs = cfg.maxDelayMs;
  return cfg;
}
function normalizeConfig(raw) {
  return coerceConfig(raw, DEFAULTS_CONFIG);
}
function lastTurnEnd(session) {
  const log = session?.log;
  if (!Array.isArray(log)) return void 0;
  const read = (index) => {
    const event = log[index];
    if (event?.type !== "turn/end") return void 0;
    const reason = event.data?.reason;
    const code = reason?.error?.code ?? reason?.error?.failure?.code ?? reason?.failure?.code;
    return {
      turn: typeof event.data?.turn === "number" ? event.data.turn : -1,
      kind: typeof reason?.kind === "string" ? reason.kind : "",
      code: typeof code === "string" ? code : void 0
    };
  };
  const near = Math.max(0, log.length - 24);
  for (let i = log.length - 1; i >= near; i -= 1) {
    const hit = read(i);
    if (hit) return hit;
  }
  const far = Math.max(0, log.length - 400);
  for (let i = near - 1; i >= far; i -= 1) {
    const hit = read(i);
    if (hit) return hit;
  }
  return void 0;
}
function makeContinuationMessage(text) {
  return Object.freeze({
    id: randomUUID(),
    role: "user",
    content: Object.freeze([Object.freeze({ type: "text", text })]),
    // 2026-09-23 第 65 轮：V4 写入校验拒绝 kind:'plugin'（V3 旧语法）——
    // 第三方生产者必须写 'plugin:<NS>'，否则续写投递时 SessionFormatError:
    // format v4 message requires a producer-owned source kind（用户可见为「本轮运行失败」）。
    source: Object.freeze({ kind: "plugin:" + NS })
  });
}
function visibleTextBeforeTurnEnd(session, turn) {
  const log = session?.log;
  if (!Array.isArray(log)) return true;
  const hasText = (content) => Array.isArray(content) && content.some((part) => part?.type === "text" && typeof part.text === "string" && part.text.trim() !== "");
  for (let i = log.length - 1, floor = Math.max(-1, log.length - 120); i > floor; i -= 1) {
    const event = log[i];
    if (!event || typeof event.type !== "string") continue;
    if (event.type === "turn/start" && event.data?.turn === turn) return false;
    if (event.type === "assistant/message" && hasText(event.data?.message?.content ?? event.data?.content)) return true;
  }
  return false;
}
function apply(ctx, config) {
  const live = normalizeConfig(config);
  diag(`activate ${DIAG_TAG} pid=${process.pid} inject=[${inject.join(",")}] ${summaryOf(live)}`);
  let scopeRef;
  let lastRaw = null;
  const current = () => {
    if (scopeRef) {
      try {
        const raw = scopeRef.get();
        if (raw !== lastRaw) syncFromScope(raw);
      } catch (error) {
        diag(`scope.get \u5931\u8D25\uFF0C\u6CBF\u7528 live\uFF1A${String(error)}`);
      }
    }
    return live;
  };
  const syncFromScope = (next) => {
    if (!next || typeof next !== "object") return;
    lastRaw = next;
    Object.assign(live, coerceConfig(next, live));
    setDiagActive(live.enabled || live.autoContinue);
  };
  const models = /* @__PURE__ */ new Map();
  const rememberModel = (id, provider, model) => {
    if (id === "" || model === "") return;
    models.set(id, { provider, model });
    while (models.size > STATE_MAX) {
      const oldest = models.keys().next().value;
      if (typeof oldest !== "string") break;
      models.delete(oldest);
    }
  };
  const modelOf = (session, provider, requested) => {
    const id = String(session?.id ?? "");
    if (id === "") return requested ?? "";
    const known = models.get(id);
    if (requested) {
      if (known?.model !== requested || known.provider !== provider) rememberModel(id, provider, requested);
      return requested;
    }
    if (known?.model) return known.model;
    let meta;
    try {
      meta = typeof session?.requestContext === "function" ? session.requestContext() : void 0;
    } catch {
    }
    let model = typeof meta?.model === "string" ? meta.model : "";
    if (model === "") {
      try {
        const header = typeof session?.requestHeader === "function" ? session.requestHeader() : void 0;
        const fromHeader = header?.config?.model;
        if (typeof fromHeader === "string") model = fromHeader;
      } catch {
      }
    }
    if (model !== "") {
      rememberModel(id, provider || (typeof meta?.provider === "string" ? meta.provider : ""), model);
    }
    return model;
  };
  ctx.inject(["settings"], (sctx) => {
    try {
      const settings = sctx?.settings;
      if (!settings) {
        diag("settings \u670D\u52A1\u4E0D\u53EF\u7528\uFF0C\u8DF3\u8FC7\u547D\u540D\u7A7A\u95F4\u6CE8\u518C");
        return;
      }
      if (typeof settings.configure === "function" && typeof settings.register !== "function") {
        try {
          sctx.effect(() => settings.configure({ auto: false }, ctx.fiber));
        } catch (error) {
          diag(`settings.configure \u5931\u8D25\uFF08\u53EF\u80FD\u5DF2\u914D\u7F6E\u8FC7\u540C\u4E00 fiber\uFF09\uFF1A${String(error)}`);
        }
        scopeRef = { get: () => config };
        lastRaw = null;
        syncFromScope(config);
        try {
          ctx.on("loader/volatile-update", () => {
            lastRaw = null;
            syncFromScope(config);
            diag(`settings sync(volatile): autoContinue=${live.autoContinue} maxContinuations=${live.maxContinuations} enabled=${live.enabled}`);
          }, { global: true });
        } catch (error) {
          diag(`loader/volatile-update \u76D1\u542C\u5931\u8D25\uFF08\u8BBE\u7F6E\u6539\u52A8\u9700\u91CD\u6302\u624D\u751F\u6548\uFF09\uFF1A${String(error)}`);
        }
        diag(`settings presentation configured (0.1.7 SettingsForms, ns=${ENTRY_ID}) ${summaryOf(live)}`);
        return;
      }
      if (typeof settings.register !== "function") {
        diag("settings \u670D\u52A1\u7F3A\u5C11 register/configure\uFF0C\u8DF3\u8FC7\u547D\u540D\u7A7A\u95F4\u6CE8\u518C");
        return;
      }
      const scope = sctx.settings.register(NS, Config, { base: { ...config || {}, logPath: LOG_FILE } });
      scopeRef = scope;
      syncFromScope(scope.get());
      diag(`settings registered ${summaryOf(live)}`);
      scope.watch((next) => {
        try {
          syncFromScope(next ?? scope.get());
          diag(`settings sync: autoContinue=${live.autoContinue} maxContinuations=${live.maxContinuations} enabled=${live.enabled}`);
        } catch (error) {
          diag(`settings sync \u5931\u8D25\uFF1A${String(error)}`);
          ctx.logger.warn("[dsh-llm-retry-settings] \u8BBE\u7F6E\u540C\u6B65\u5931\u8D25", error);
        }
      });
    } catch (error) {
      diag(`settings register \u5931\u8D25\uFF1A${String(error)}`);
      ctx.logger.warn("[dsh-llm-retry-settings] settings \u6CE8\u518C\u5931\u8D25", error);
    }
  });
  const retryCounts = /* @__PURE__ */ new WeakMap();
  const retriesUsed = (session, provider) => {
    let counts = retryCounts.get(session);
    if (!counts) {
      counts = /* @__PURE__ */ Object.create(null);
      const log = session.log;
      for (let i = (log?.length ?? 0) - 1; i >= 0; i -= 1) {
        const { type, data } = log[i];
        if (type === "step/start" || type === "turn/end") break;
        if (type === "llm/retry" && data.mode === "normal") bump(counts, data.provider);
      }
      retryCounts.set(session, counts);
    }
    return counts[provider] ?? 0;
  };
  const onRequestFailure = (payload, next) => {
    const reason = payload?.reason;
    if (reason !== void 0 && reason.kind !== "error") return next ? next() : void 0;
    const failure = payload?.failure ?? (reason ? reason.failure : void 0);
    const cfg = current();
    const code = payload?.code ?? failure?.code ?? "";
    const provider = typeof payload?.provider === "string" ? payload.provider : typeof payload?.config?.provider === "string" ? payload.config.provider : "";
    const session = payload?.agent?.session;
    const model = modelOf(session, provider, payload?.config?.model);
    const override = matchOverride(cfg.overrides, provider, model);
    const eff = {
      maxRetries: override && override.maxRetries >= 0 ? override.maxRetries : cfg.maxRetries,
      initialDelayMs: override && override.initialDelayMs >= 0 ? override.initialDelayMs : cfg.initialDelayMs,
      maxDelayMs: override && override.maxDelayMs >= 0 ? override.maxDelayMs : cfg.maxDelayMs,
      jitterRatio: override && override.jitterRatio >= 0 ? override.jitterRatio : cfg.jitterRatio
    };
    if (eff.initialDelayMs > eff.maxDelayMs) eff.initialDelayMs = eff.maxDelayMs;
    const hintRaw = failure?.providerRetryAfterMs;
    const hint = typeof hintRaw === "number" && Number.isFinite(hintRaw) && hintRaw > 0 ? Math.floor(hintRaw) : 0;
    if (cfg.enabled && hint > 0 && cfg.honorProviderRetryAfter) {
      const cap = Math.max(1e3, cfg.maxProviderRetryAfterMs);
      const used = Math.min(hint, cap);
      if (used < hint && failure && payload) {
        const capped = { ...failure, providerRetryAfterMs: used };
        if (payload.failure) payload.failure = capped;
        else if (reason) payload.reason = { ...reason, failure: capped };
      }
      if (used > eff.maxDelayMs) eff.maxDelayMs = cap;
      diag(
        `provider retry-after: \u4E0A\u6E38\u5EFA\u8BAE ${hint}ms \u2192 \u91C7\u7528 ${used}ms\uFF08maxDelayMs \u62AC\u5230 ${eff.maxDelayMs}ms${used < hint ? "\uFF0C\u5EFA\u8BAE\u5DF2\u6309\u4E0A\u9650\u622A\u65AD" : ""}\uFF09`
      );
    }
    diag(
      `request-error enabled=${cfg.enabled} code=${code || "(n/a)"} provider=${provider || "(n/a)"} model=${model || "(n/a)"}${override ? ` override=${override.provider}/${override.model}` : ""}${hint > 0 ? ` retryAfter=${hint}ms` : ""}`
    );
    if (cfg.enabled && payload && payload.retryPolicy && typeof payload.retryPolicy === "object") {
      const p = payload.retryPolicy;
      if (p.mode === "normal" && session && retriesUsed(session, provider) >= eff.maxRetries) eff.maxRetries = 0;
      const mergedCodes = cfg.retryableCodes.length > 0 ? [.../* @__PURE__ */ new Set([...p.retryableCodes ?? [], ...cfg.retryableCodes])] : p.retryableCodes;
      payload.retryPolicy = {
        ...p,
        ...p.mode === "normal" ? { maxRetries: eff.maxRetries } : {},
        ...mergedCodes ? { retryableCodes: mergedCodes } : {},
        initialDelayMs: eff.initialDelayMs,
        maxDelayMs: eff.maxDelayMs,
        jitterRatio: eff.jitterRatio
      };
    }
    return next ? next() : void 0;
  };
  ctx.on("agent/request-error", onRequestFailure, { prepend: true });
  ctx.on("agent/request-finish", onRequestFailure, { prepend: true });
  let disposed = false;
  ctx.effect(
    () => () => {
      disposed = true;
    },
    "dsh-llm-retry-settings: dispose guard"
  );
  const states = /* @__PURE__ */ new Map();
  const stateOf = (id) => {
    let state = states.get(id);
    if (!state) {
      state = { chain: 0, capped: false, lastTurn: -1 };
      states.set(id, state);
      while (states.size > STATE_MAX) {
        const oldest = states.keys().next().value;
        if (typeof oldest !== "string") break;
        states.delete(oldest);
      }
    }
    return state;
  };
  const handleTurnEnd = (session, turn, kind, via, agentHint, errorCode) => {
    const cfg = current();
    const state = stateOf(String(session.id));
    if (state.lastTurn === turn) return;
    state.lastTurn = turn;
    const truncation = kind === "max-tokens";
    const transientFailure = kind === "error" && cfg.continueOnError && TRANSIENT_CONTINUE_CODES.has(errorCode ?? "");
    if (!truncation && !transientFailure) {
      state.chain = 0;
      state.capped = false;
      return;
    }
    diag(
      `turn/end via=${via} session=${session.id} turn=${turn} kind=${kind}${transientFailure ? ` code=${errorCode}` : ""} autoContinue=${cfg.autoContinue} maxContinuations=${cfg.maxContinuations} chain=${state.chain}`
    );
    if (!cfg.autoContinue) return;
    if (state.chain >= cfg.maxContinuations) {
      if (!state.capped) {
        state.capped = true;
        stats.capped += 1;
        pushStat({ t: Date.now(), kind: "cap", turn });
        diag(`bail via=${via}: \u8FDE\u7EED\u7EED\u5199\u89E6\u9876\uFF08${state.chain}/${cfg.maxContinuations}\uFF09session=${session.id}`);
        ctx.logger.info(
          `[dsh-llm-retry-settings] \u4F1A\u8BDD ${session.id} \u8FDE\u7EED\u7EED\u5199\u5DF2\u8FBE\u4E0A\u9650\uFF08${cfg.maxContinuations} \u6B21\uFF09\uFF0C\u505C\u6B62\u81EA\u52A8\u7EED\u5199`
        );
      }
      return;
    }
    let agent = agentHint;
    if (!agent) {
      const agents = ctx.agents;
      if (!agents || typeof agents.get !== "function") {
        diag(`bail via=${via}: ctx.agents \u4E0D\u53EF\u7528\uFF08inject \u672A\u6EE1\u8DB3\uFF1F\uFF09`);
        return;
      }
      agent = agents.get(session.id);
      if (!agent) {
        diag(`bail via=${via}: agents.get(${session.id}) \u65E0\u5B9E\u4F8B`);
        return;
      }
    }
    if (agent.session?.id !== session.id) {
      diag(`bail via=${via}: agent.session.id=${agent.session?.id} \u4E0E\u4E8B\u4EF6 session.id=${session.id} \u4E0D\u7B26`);
      return;
    }
    if (typeof agent.followup !== "function") {
      diag(`bail via=${via}: agent.followup \u4E0D\u662F\u51FD\u6570\uFF08type=${typeof agent.followup}\uFF09`);
      return;
    }
    if (inboxBusy(agent)) {
      stats.skipped += 1;
      pushStat({ t: Date.now(), kind: "skip", turn });
      diag(`bail via=${via}: inbox \u5DF2\u6709\u5F85\u5904\u7406\u6D88\u606F\uFF0C\u8DF3\u8FC7\u81EA\u52A8\u7EED\u5199 session=${session.id}`);
      return;
    }
    const hasVisibleText = visibleTextBeforeTurnEnd(session, turn);
    const sessionId = String(session.id);
    const attempt = (round) => {
      void (async () => {
        try {
          if (typeof agent.whenIdle === "function") await agent.whenIdle();
          else await new Promise((resolve2) => setTimeout(resolve2, 0));
          if (disposed || state.lastTurn !== turn || states.get(sessionId) !== state) {
            diag(
              `\u653E\u5F03\u6295\u9012 round=${round} via=${via} session=${sessionId} turn=${turn} disposed=${disposed} lastTurn=${state.lastTurn} chain=${state.chain}`
            );
            return;
          }
          if (inboxBusy(agent)) {
            stats.skipped += 1;
            pushStat({ t: Date.now(), kind: "skip", turn });
            diag(`\u653E\u5F03\u6295\u9012 round=${round} via=${via} session=${sessionId}\uFF1A\u7B49\u5F85\u671F\u95F4 inbox \u5DF2\u6709\u65B0\u6D88\u606F`);
            return;
          }
          const fresh = current();
          if (!fresh.autoContinue || state.chain >= fresh.maxContinuations || transientFailure && !fresh.continueOnError) {
            diag(`\u653E\u5F03\u6295\u9012 round=${round} via=${via} session=${sessionId}\uFF1A\u7B49\u5F85\u671F\u95F4\u7EED\u5199\u8BBE\u7F6E\u5DF2\u53D8\u5316`);
            return;
          }
          const custom = fresh.continuationPrompt.trim();
          const prompt = custom || (transientFailure ? DEFAULT_ERROR_CONTINUATION_PROMPT : DEFAULT_CONTINUATION_PROMPT);
          agent.followup(makeContinuationMessage(prompt));
          state.chain += 1;
          stats.continues += 1;
          const known = models.get(sessionId);
          pushStat({ t: Date.now(), kind: "continue", turn, provider: known?.provider, model: known?.model });
          diag(`\u7EED\u5199\u5DF2\u6295\u9012 round=${round} via=${via} session=${sessionId} turn=${turn} prompt=${custom ? "custom" : "default"} text=${hasVisibleText ? "yes" : "no"} chain=${state.chain}/${fresh.maxContinuations}`);
        } catch (error) {
          diag(`\u7EED\u5199\u6295\u9012\u5931\u8D25 round=${round} via=${via} session=${sessionId} turn=${turn}\uFF1A${String(error)}`);
          if (round === 1 && String(error).includes("reenter")) setTimeout(() => attempt(2), 0);
        }
      })();
    };
    attempt(1);
  };
  ctx.on(
    "session/event",
    (session, event) => {
      try {
        if (!session || !event || typeof event.type !== "string") return;
        switch (event.type) {
          case "step/start":
            retryCounts.delete(session);
            return;
          case "llm/retry": {
            const counts = retryCounts.get(session);
            if (counts && event.data.mode === "normal") bump(counts, event.data.provider);
            return;
          }
          case "llm/retry-started": {
            if (!current().enabled) return;
            const { retryId, retry } = event.data;
            const plan = session.log.findLast((e) => e.type === "llm/retry")?.data;
            if (!plan || plan.retryId !== retryId || plan.retry !== retry) return;
            const { provider, turn, delayMs } = plan;
            const code = plan.failure.code;
            const model = modelOf(session, provider);
            stats.retries += 1;
            bump(stats.byCode, code);
            bump(stats.byProvider, provider);
            pushStat({ t: event.time, kind: "retry", code, provider, model, turn, delayMs });
            return;
          }
          case "user/message": {
            const source = event.data && event.data.source;
            const kind = source && source.kind;
            if (kind === "user") {
              const id = String(session.id);
              const state = states.get(id);
              if (!state) return;
              if (state.chain > 0) diag(`\u4EBA\u5DE5\u53D1\u8A00\uFF0C\u91CD\u7F6E\u7EED\u5199\u94FE session=${session.id} chain=${state.chain}`);
              states.set(id, { chain: 0, capped: false, lastTurn: state.lastTurn });
              return;
            }
            if (kind === "plugin" && source.plugin === NS || kind === "plugin:" + NS) {
              diag(`\u7EED\u5199\u6D88\u606F\u5DF2\u5165\u4F1A\u8BDD session=${session.id}`);
            }
            return;
          }
          // 旧内核的失败事件不带模型名，提前缓存请求元数据。
          case "request/context":
          case "request/header": {
            const meta = event.type === "request/context" ? event.data : event.data?.header?.config;
            const model = meta?.model;
            if (typeof model === "string") {
              rememberModel(String(session.id), typeof meta?.provider === "string" ? meta.provider : "", model);
            }
            return;
          }
          case "turn/end": {
            retryCounts.delete(session);
            const reason = event.data && event.data.reason;
            if (!reason || typeof reason.kind !== "string") return;
            const code = reason.error?.code ?? reason.error?.failure?.code ?? reason.failure?.code;
            handleTurnEnd(
              session,
              typeof event.data.turn === "number" ? event.data.turn : -1,
              reason.kind,
              "session/event",
              void 0,
              typeof code === "string" ? code : void 0
            );
            return;
          }
          default:
            return;
        }
      } catch (error) {
        diag(`\u4F1A\u8BDD\u4E8B\u4EF6\u5904\u7406\u5F02\u5E38\uFF08${event.type}\uFF09\uFF1A${error instanceof Error ? `${error.message}
${error.stack ?? ""}` : String(error)}`);
        ctx.logger.warn("[dsh-llm-retry-settings] \u4F1A\u8BDD\u4E8B\u4EF6\u5904\u7406\u5931\u8D25", error);
      }
    }
  );
  ctx.on("agent/status", (payload) => {
    try {
      if (!payload || payload.status !== "idle") return;
      if (!current().autoContinue) return;
      const session = payload.agent?.session;
      if (!session || session.id === void 0) return;
      const end = lastTurnEnd(session);
      if (!end) return;
      handleTurnEnd(session, end.turn, end.kind, "agent/status", payload.agent, end.code);
    } catch (error) {
      diag(`\u81EA\u52A8\u7EED\u5199\u5904\u7406\u5F02\u5E38\uFF08agent/status\uFF09\uFF1A${String(error)}`);
    }
  });
  ctx.on("session/disposed", (session) => {
    if (!session) return;
    const id = String(session.id);
    states.delete(id);
    models.delete(id);
  });
  ctx.inject(["webServer"], (wctx) => {
    try {
      const ws = wctx?.webServer;
      if (!ws || typeof ws.register !== "function") {
        diag("webServer \u4E0D\u53EF\u7528\uFF1A\u89C2\u6D4B\u8DEF\u7531\u672A\u6CE8\u518C\uFF08\u89C2\u6D4B\u9762\u677F\u5C06\u663E\u793A\u5360\u4F4D\uFF09");
        return;
      }
      const json = (res, code, body) => {
        try {
          const text = JSON.stringify(body);
          res.writeHead(code, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
            "content-length": Buffer.byteLength(text)
          });
          res.end(text);
        } catch {
        }
      };
      const tryRegister = (route) => {
        try {
          return ws.register(route);
        } catch (error) {
          diag(`\u89C2\u6D4B\u8DEF\u7531\u6CE8\u518C\u5931\u8D25\uFF08${String(route?.path ?? "?")}\uFF09\uFF1A${String(error)}`);
          try {
            ctx.logger?.warn?.("[dsh-llm-retry-settings] \u89C2\u6D4B\u8DEF\u7531\u6CE8\u518C\u5931\u8D25", error);
          } catch {
          }
          return void 0;
        }
      };
      const routes = [
        tryRegister({
          kind: "exact",
          path: STATS_PATH,
          handler: (req, res) => {
            if (req.method !== "GET" && req.method !== "HEAD") {
              json(res, 405, { error: "method not allowed" });
              return;
            }
            const cfg = current();
            const { recent, lifetime } = readEventStats();
            json(res, 200, {
              plugin: name,
              diagTag: DIAG_TAG,
              pid: process.pid,
              now: Date.now(),
              config: {
                ...cfg,
                continuationPrompt: cfg.continuationPrompt.trim() === "" ? "(\u5185\u7F6E\u9ED8\u8BA4)" : "(\u81EA\u5B9A\u4E49)"
              },
              stats: { ...stats, recent },
              lifetime,
              models: Object.fromEntries(models)
            });
          }
        }),
        tryRegister({
          kind: "exact",
          path: LOG_ROUTE_PATH,
          handler: (req, res) => {
            if (req.method !== "GET" && req.method !== "HEAD") {
              json(res, 405, { error: "method not allowed" });
              return;
            }
            const url = new URL(String(req.url ?? LOG_ROUTE_PATH), "http://localhost");
            const raw = url.searchParams.get("tail");
            const asked = raw === null || raw.trim() === "" ? 80 : Number(raw);
            const tail = Math.min(Math.max(Number.isFinite(asked) ? Math.trunc(asked) : 80, 1), 500);
            try {
              const lines = readLogTail(tail);
              json(res, 200, { path: LOG_FILE, tail, lines });
            } catch (error) {
              json(res, 200, { path: LOG_FILE, tail: 0, lines: [], error: String(error) });
            }
          }
        })
      ];
      const disposeAll = () => {
        for (const dispose of routes) {
          try {
            dispose?.();
          } catch {
          }
        }
      };
      if (typeof wctx.effect === "function") {
        wctx.effect(() => disposeAll, "dsh-llm-retry-settings: observation routes");
      }
      diag(`\u89C2\u6D4B\u8DEF\u7531\u5DF2\u6CE8\u518C\uFF1A${STATS_PATH} / ${LOG_ROUTE_PATH}`);
    } catch (error) {
      diag(`\u89C2\u6D4B\u8DEF\u7531\u6CE8\u518C\u5931\u8D25\uFF1A${String(error)}`);
    }
  });
}
export {
  Config,
  DEFAULTS,
  apply,
  inject,
  name
};
