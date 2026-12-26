// an in-memory stand-in for firebase/firestore/lite; tests/rules runs the same code against the emulator

type Data = Record<string, unknown>
type Ref = { path: string; id: string }
type Filter = { field: string; op: string; value: unknown }
type Query = { path: string; filters: Filter[] }

const DELETE = Symbol("delete")

export const cloud = {
  docs: new Map<string, Data>(),
  // what each request asked for, to count what a sync costs
  log: [] as string[],
  // throws or waits before a commit that deletes the document at this path
  onDelete: async (_path: string): Promise<void> => {},
  // runs before any request is answered
  onRequest: async (_what: string): Promise<void> => {},
  reset() {
    cloud.docs.clear()
    cloud.log.length = 0
    cloud.onDelete = async () => {}
    cloud.onRequest = async () => {}
  },
}

export function denied(): Error {
  return Object.assign(new Error("Missing or insufficient permissions."), {
    code: "permission-denied",
  })
}

export class FieldPath {
  readonly parts: string[]
  constructor(...parts: string[]) {
    this.parts = parts
  }
}

const copy = <T>(value: T): T => structuredClone(value)
const request = async (what: string) => {
  cloud.log.push(what)
  await cloud.onRequest(what)
}

const refOf = (path: string): Ref => ({ path, id: path.split("/").at(-1) ?? "" })
const snapOf = (path: string) => {
  const held = cloud.docs.get(path)
  const data = held && copy(held)
  return { id: refOf(path).id, ref: refOf(path), exists: () => !!data, data: () => data }
}

export const deleteField = () => DELETE
export const collection = (_db: unknown, ...parts: string[]): Query => ({
  path: parts.join("/"),
  filters: [],
})
export function doc(first: unknown, ...parts: string[]): Ref {
  if (parts.length > 0) return refOf(parts.join("/"))
  return refOf(`${(first as Query).path}/auto-${cloud.docs.size}-${Math.random()}`)
}
export const where = (field: string, op: string, value: unknown): Filter => ({ field, op, value })
export const limit = (): null => null
export const query = (from: Query, ...filters: Array<Filter | null>): Query => ({
  ...from,
  filters: [...from.filters, ...filters.filter((f): f is Filter => f !== null)],
})

function matching({ path, filters }: Query): string[] {
  return [...cloud.docs.keys()].filter((key) => {
    if (!key.startsWith(`${path}/`) || key.slice(path.length + 1).includes("/")) return false
    const data = cloud.docs.get(key) ?? {}
    return filters.every(({ field, op, value }) =>
      op === "==" ? data[field] === value : (data[field] as number) > (value as number)
    )
  })
}

export async function getDocs(from: Query) {
  await request(`list ${from.path}`)
  const docs = matching(from).map(snapOf)
  return { docs, size: docs.length }
}
export async function getDoc(ref: Ref) {
  await request(`get ${ref.path}`)
  return snapOf(ref.path)
}
export const count = () => "count"
export const sum = (field: string) => ({ field })
export async function getAggregate(from: Query) {
  await request(`count ${from.path}`)
  const held = matching(from).map((key) => Number(cloud.docs.get(key)?.updatedAt ?? 0))
  return { data: () => ({ count: held.length, sum: held.reduce((a, b) => a + b, 0) }) }
}

function put(data: Data, parts: string[], value: unknown) {
  const [head, ...rest] = parts
  if (rest.length > 0) {
    const inner = { ...((data[head] as Data | undefined) ?? {}) }
    data[head] = inner
    put(inner, rest, value)
  } else if (value === DELETE) delete data[head]
  else data[head] = copy(value)
}

function update(ref: Ref, args: unknown[]) {
  const held = cloud.docs.get(ref.path)
  if (!held) throw Object.assign(new Error("No document to update"), { code: "not-found" })
  const next = copy(held)
  const pairs =
    args.length === 1
      ? Object.entries(args[0] as Data)
      : args.flatMap((field, i) => (i % 2 === 0 ? [[field, args[i + 1]] as const] : []))
  for (const [field, value] of pairs) {
    put(next, field instanceof FieldPath ? field.parts : [String(field)], value)
  }
  cloud.docs.set(ref.path, next)
}

export async function setDoc(ref: Ref, data: Data) {
  await request(`set ${ref.path}`)
  cloud.docs.set(ref.path, copy(data))
}
export async function deleteDoc(ref: Ref) {
  await request(`delete ${ref.path}`)
  await cloud.onDelete(ref.path)
  cloud.docs.delete(ref.path)
}

export function writeBatch() {
  const writes: Array<{ path: string; removes: boolean; run: () => void }> = []
  const push = (ref: Ref, removes: boolean, run: () => void) =>
    void writes.push({ path: ref.path, removes, run })
  return {
    set: (ref: Ref, data: Data) => push(ref, false, () => cloud.docs.set(ref.path, copy(data))),
    update: (ref: Ref, ...args: unknown[]) => push(ref, false, () => update(ref, args)),
    delete: (ref: Ref) => push(ref, true, () => cloud.docs.delete(ref.path)),
    commit: async () => {
      await request(`commit ${writes.map((w) => w.path).join(" ")}`)
      for (const { path, removes } of writes) if (removes) await cloud.onDelete(path)
      for (const { run } of writes) run()
    },
  }
}

export async function runTransaction<T>(
  _db: unknown,
  work: (tx: {
    get: (ref: Ref) => Promise<ReturnType<typeof snapOf>>
    set: (ref: Ref, data: Data) => void
    update: (ref: Ref, ...args: unknown[]) => void
  }) => Promise<T>
): Promise<T> {
  const batch = writeBatch()
  const result = await work({
    get: async (ref) => getDoc(ref),
    set: (ref, data) => batch.set(ref, data),
    update: (ref, ...args) => batch.update(ref, ...args),
  })
  await batch.commit()
  return result
}
