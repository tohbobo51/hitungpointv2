export type Identity = { id: string; name: string; normalizedName: string }
export type RosterRow = { id: string; tournamentId: string; name: string; timId: string | null }
export type ResultRow = { id: string; tournamentId: string; matchId: number; teamName: string; timId: string | null }
export type AliasRow = { tournamentId: string; alias: string; officialName: string }
export type BackfillInput = { identities: Identity[]; roster: RosterRow[]; results: ResultRow[]; aliases: AliasRow[] }

export function normalizeIdentity(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function planArchiveBackfill(input: BackfillInput) {
  const conflicts: string[] = []
  const identities = new Map(input.identities.map((item) => [item.normalizedName, item]))
  const identitiesById = new Map(input.identities.map((item) => [item.id, item]))
  const names = new Map<string, string>()
  const aliasMap = new Map<string, { target: string; name: string }>()
  const aliasKey = (tournamentId: string, name: string) => JSON.stringify([tournamentId, name])
  const recordName = (name: string) => {
    const display = name.trim().replace(/\s+/g, ' ')
    const key = normalizeIdentity(display)
    if (key && !names.has(key)) names.set(key, display)
    return key
  }

  for (const identity of input.identities) {
    if (!identity.normalizedName || normalizeIdentity(identity.name) !== identity.normalizedName) {
      conflicts.push(`Identitas ${identity.id} memiliki nama normalisasi yang tidak cocok.`)
    }
  }

  for (const alias of input.aliases) {
    const from = normalizeIdentity(alias.alias)
    const target = recordName(alias.officialName)
    if (!from || !target) {
      conflicts.push(`Alias kosong pada sesi ${alias.tournamentId}.`)
      continue
    }
    const key = aliasKey(alias.tournamentId, from)
    const previous = aliasMap.get(key)
    if (previous && previous.target !== target) {
      conflicts.push(`Alias "${alias.alias}" pada sesi ${alias.tournamentId} memiliki lebih dari satu tujuan.`)
    } else {
      aliasMap.set(key, { target, name: alias.officialName.trim().replace(/\s+/g, ' ') })
    }
  }

  for (const [key, alias] of aliasMap) {
    const [tournamentId, from] = JSON.parse(key) as [string, string]
    const next = aliasMap.get(aliasKey(tournamentId, alias.target))
    if (from !== alias.target && next && next.target !== alias.target) {
      conflicts.push(`Alias berantai atau siklus pada sesi ${tournamentId}: "${from}".`)
    }
  }

  const rosterKeys = new Set<string>()
  for (const row of input.roster) {
    const key = recordName(row.name)
    if (!key) {
      conflicts.push(`Nama roster kosong: ${row.id}.`)
      continue
    }
    const unique = aliasKey(row.tournamentId, key)
    if (rosterKeys.has(unique)) conflicts.push(`Nama roster duplikat setelah normalisasi pada sesi ${row.tournamentId}: "${row.name}".`)
    rosterKeys.add(unique)
    const alias = aliasMap.get(unique)
    if (alias && alias.target !== key) {
      conflicts.push(`Nama roster "${row.name}" juga menjadi alias untuk tim lain pada sesi ${row.tournamentId}.`)
    }
  }

  const matchKeys = new Set<string>()
  const links: Array<{ table: 'Team' | 'TeamResult'; id: string; normalizedName: string; currentTimId: string | null }> = []
  for (const row of input.roster) {
    const key = normalizeIdentity(row.name)
    if (key) links.push({ table: 'Team', id: row.id, normalizedName: key, currentTimId: row.timId })
  }
  for (const row of input.results) {
    const nameKey = normalizeIdentity(row.teamName)
    if (!nameKey) {
      conflicts.push(`Nama hasil kosong: ${row.id}.`)
      continue
    }
    const alias = aliasMap.get(aliasKey(row.tournamentId, nameKey))
    const key = alias?.target ?? recordName(row.teamName)
    const matchKey = JSON.stringify([row.matchId, key])
    if (matchKeys.has(matchKey)) {
      conflicts.push(`Tim "${alias?.name ?? row.teamName}" muncul lebih dari sekali di match ${row.matchId}.`)
    }
    matchKeys.add(matchKey)
    links.push({ table: 'TeamResult', id: row.id, normalizedName: key, currentTimId: row.timId })
  }

  for (const link of links) {
    if (!link.currentTimId) continue
    const linked = identitiesById.get(link.currentTimId)
    if (!linked || linked.normalizedName !== link.normalizedName) {
      conflicts.push(`Identitas terpasang pada ${link.table} ${link.id} tidak cocok; perlu peninjauan manual.`)
    }
  }

  return {
    conflicts,
    identitiesToCreate: [...names.entries()]
      .filter(([key]) => !identities.has(key))
      .map(([normalizedName, name]) => ({ normalizedName, name }))
      .sort((a, b) => a.normalizedName.localeCompare(b.normalizedName)),
    linksToCreate: links.filter((link) => !link.currentTimId),
    counts: { identities: input.identities.length, roster: input.roster.length, results: input.results.length, aliases: input.aliases.length },
  }
}
