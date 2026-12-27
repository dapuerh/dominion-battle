import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import {
  MAX_MEMBERS_PER_CLUB,
  applyLockedRankColors,
  createDefaultMapTiles,
  createDefaultRules,
  generateClubsPreset,
  randomizeClubsMemberPower,
  rankClubMembers,
  scaleClubPower,
  validateConfigBundle,
} from '../engine'
import { localizeText } from '../utils/i18n'
import type {
  AdminTab,
  AppMode,
  BuildingSpec,
  BuildingType,
  ClubConfig,
  DiplomacyRelation,
  FullConfigBundle,
  GameRulesConfig,
  HexTileConfig,
  Language,
  MemberConfig,
  MemberRole,
  PowerDistributionPreset,
  PvpWinRateTier,
  SimulationMode,
} from '../engine'

// Bumped to v3 so the fixed 西北區鐘樓4 (-3, -1) default map loads cleanly
const STORAGE_KEY = 'hex-dominion-config-v3'

interface ConfigStoreState {
  language: Language
  appMode: AppMode
  setupTargetMode: 'play' | 'spectate'
  simulationMode: SimulationMode
  adminTab: AdminTab
  clubs: ClubConfig[]
  rules: GameRulesConfig
  mapTiles: HexTileConfig[]
  savedDefaultMapTiles: HexTileConfig[] | null
  selectedClubId: string
  /** Selected club & member for BOTH Single-Player Control & AI Spectate player POV */
  playerControlClubId: string
  playerControlMemberId: string
  /** Diplomacy relation of the other 19 clubs relative to playerControlClubId */
  diplomacy: Record<string, DiplomacyRelation>
  /** Ordered non-ally (hostile/neutral) club IDs for Top-4 focus club AI priority attack */
  attackPriorityClubIds: string[]
  lastSavedAt: string

  // Navigation & Language
  setLanguage: (lang: Language) => void
  setAppMode: (mode: AppMode) => void
  setSetupTargetMode: (mode: 'play' | 'spectate') => void
  setSimulationMode: (mode: SimulationMode) => void
  setAdminTab: (tab: AdminTab) => void
  setSelectedClubId: (clubId: string) => void
  setPlayerControlTarget: (clubId: string, memberId: string) => void
  /** In Ally Coalition mode, switch primary POV club while keeping the previous primary club as an Ally */
  setPrimaryCoalitionClub: (clubId: string, memberId: string) => void

  // Diplomacy & Attack Priority CRUD
  setClubDiplomacy: (clubId: string, relation: DiplomacyRelation) => void
  setDiplomacyBatch: (relations: Record<string, DiplomacyRelation>) => void
  resetDiplomacy: () => void
  setAttackPriorityClubIds: (clubIds: string[]) => void

  // Club & member CRUD (club color is locked by total power rank and cannot be changed)
  updateClubMeta: (
    clubId: string,
    patch: Partial<Pick<ClubConfig, 'name' | 'description'>>,
  ) => void
  addMember: (clubId: string, name: string, basePower: number) => boolean
  updateMember: (
    clubId: string,
    memberId: string,
    patch: Partial<Pick<MemberConfig, 'name' | 'basePower' | 'serums'>>,
  ) => void
  resetClubSerums: (clubId: string) => void
  setClubDeployCount: (clubId: string, count: number) => void
  setClubDeployedMembers: (clubId: string, memberIds: string[]) => void
  setClubMemberRole: (
    clubId: string,
    memberId: string,
    role: MemberRole,
  ) => { ok: boolean; reason?: string }
  resetClubRoles: (clubId: string) => void
  deleteMember: (clubId: string, memberId: string) => void
  scaleClub: (clubId: string, percentDelta: number) => void
  replaceClubMembers: (clubId: string, members: MemberConfig[]) => void
  batchImportClubsCsv: (
    clubsByName: Map<string, MemberConfig[]>,
    mode: 'replace' | 'append',
  ) => { updatedClubs: number; totalMembers: number }
  regenerateAllClubs: (
    preset: PowerDistributionPreset,
    seed: number,
    membersPerClub?: number,
  ) => void
  /** Refreshes all 20 clubs' member powers + generates a new RNG seed (re-triggering 4-ring matchmaking) */
  refreshClubPowersAndSeed: () => number

  // Map editor CRUD
  updateMapTile: (
    q: number,
    r: number,
    updater: (tile: HexTileConfig) => HexTileConfig,
  ) => void
  saveCurrentMapAsDefault: () => void
  loadSavedDefaultMap: () => boolean
  resetMapToFactory: () => void

  // Global rules CRUD
  updateRules: (patch: Partial<GameRulesConfig>) => void
  updateBuildingSpec: (
    type: BuildingType,
    patch: Partial<Pick<BuildingSpec, 'hp' | 'points'>>,
  ) => void
  updatePvpTier: (
    tierId: string,
    patch: Partial<Pick<PvpWinRateTier, 'minGapRatio' | 'maxGapRatio' | 'winChance'>>,
  ) => void
  resetRules: () => void

  // Full bundle JSON export/import
  exportConfigBundle: () => FullConfigBundle
  importConfigBundle: (raw: unknown) => { ok: boolean; error?: string }
  resetAllToFactory: () => void
}

const initialClubs = generateClubsPreset('tiered', 20260401, MAX_MEMBERS_PER_CLUB)
const initialRules = createDefaultRules()
const initialMapTiles = createDefaultMapTiles()

export const useConfigStore = create<ConfigStoreState>()(
  persist(
    (set, get) => ({
      language: 'zh-TW',
      appMode: 'home',
      setupTargetMode: 'spectate',
      simulationMode: 'single',
      adminTab: 'clubs',
      clubs: initialClubs,
      rules: initialRules,
      mapTiles: initialMapTiles,
      savedDefaultMapTiles: null,
      selectedClubId: initialClubs[0].id,
      playerControlClubId: initialClubs[0].id,
      playerControlMemberId: initialClubs[0].members[0]?.id ?? '',
      diplomacy: {},
      attackPriorityClubIds: [],
      lastSavedAt: new Date().toISOString(),

      setLanguage: (language) => set({ language }),
      setAppMode: (appMode) => set({ appMode: appMode === 'play' ? 'spectate' : appMode }),
      setSetupTargetMode: () => set({ setupTargetMode: 'spectate' }),
      setSimulationMode: (simulationMode) => set({ simulationMode }),
      setAdminTab: (adminTab) => set({ adminTab }),
      setSelectedClubId: (selectedClubId) => set({ selectedClubId }),
      setPlayerControlTarget: (playerControlClubId, playerControlMemberId) =>
        set((state) => {
          const nextDip = { ...state.diplomacy }
          delete nextDip[playerControlClubId]
          const clubChanged = state.playerControlClubId !== playerControlClubId
          return {
            playerControlClubId,
            playerControlMemberId,
            diplomacy: nextDip,
            attackPriorityClubIds: clubChanged
              ? []
              : state.attackPriorityClubIds.filter((id) => id !== playerControlClubId),
          }
        }),
      setPrimaryCoalitionClub: (clubId, memberId) =>
        set((state) => {
          const prevId = state.playerControlClubId
          const nextDip = { ...state.diplomacy }
          if (prevId && prevId !== clubId) {
            nextDip[prevId] = 'ally'
          }
          delete nextDip[clubId]
          return {
            playerControlClubId: clubId,
            playerControlMemberId: memberId,
            diplomacy: nextDip,
            attackPriorityClubIds: state.attackPriorityClubIds.filter(
              (id) => id !== clubId && id !== prevId,
            ),
            lastSavedAt: new Date().toISOString(),
          }
        }),

      setClubDiplomacy: (clubId, relation) =>
        set((state) => ({
          diplomacy: {
            ...state.diplomacy,
            [clubId]: relation,
          },
          attackPriorityClubIds:
            relation === 'ally'
              ? state.attackPriorityClubIds.filter((id) => id !== clubId)
              : state.attackPriorityClubIds,
          lastSavedAt: new Date().toISOString(),
        })),

      setDiplomacyBatch: (relations) =>
        set((state) => ({
          diplomacy: { ...relations },
          attackPriorityClubIds: state.attackPriorityClubIds.filter(
            (id) => (relations[id] ?? 'neutral') !== 'ally',
          ),
          lastSavedAt: new Date().toISOString(),
        })),

      resetDiplomacy: () =>
        set({
          diplomacy: {},
          lastSavedAt: new Date().toISOString(),
        }),

      setAttackPriorityClubIds: (clubIds) =>
        set({
          attackPriorityClubIds: [...clubIds],
          lastSavedAt: new Date().toISOString(),
        }),

      updateClubMeta: (clubId, patch) =>
        set((state) => ({
          clubs: state.clubs.map((c) =>
            c.id === clubId
              ? {
                  ...c,
                  ...(patch.name !== undefined ? { name: patch.name } : {}),
                  ...(patch.description !== undefined ? { description: patch.description } : {}),
                }
              : c,
          ),
          lastSavedAt: new Date().toISOString(),
        })),

      addMember: (clubId, name, basePower) => {
        const club = get().clubs.find((c) => c.id === clubId)
        if (!club || club.members.length >= MAX_MEMBERS_PER_CLUB) {
          return false
        }
        const trimmedName = name.trim() || `新成員 ${club.members.length + 1}`
        const safePower = Math.max(1, Math.round(basePower || 1000))
        const newMember: MemberConfig = {
          id: `${clubId}-m-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          name: trimmedName,
          basePower: safePower,
        }
        set((state) => ({
          clubs: applyLockedRankColors(
            state.clubs.map((c) =>
              c.id === clubId ? { ...c, members: [...c.members, newMember] } : c,
            ),
          ),
          lastSavedAt: new Date().toISOString(),
        }))
        return true
      },

      updateMember: (clubId, memberId, patch) =>
        set((state) => ({
          clubs: applyLockedRankColors(
            state.clubs.map((c) => {
              if (c.id !== clubId) return c
              return {
                ...c,
                members: c.members.map((m) =>
                  m.id === memberId
                    ? {
                        ...m,
                        ...(patch.name !== undefined ? { name: patch.name } : {}),
                        ...(patch.basePower !== undefined
                          ? { basePower: Math.max(1, Math.round(patch.basePower)) }
                          : {}),
                        ...(patch.serums !== undefined
                          ? { serums: Math.max(0, Math.floor(patch.serums)) }
                          : {}),
                      }
                    : m,
                ),
              }
            }),
          ),
          lastSavedAt: new Date().toISOString(),
        })),

      resetClubSerums: (clubId) =>
        set((state) => ({
          clubs: state.clubs.map((c) => {
            if (c.id !== clubId) return c
            return {
              ...c,
              members: c.members.map((m) => {
                const copy = { ...m }
                delete copy.serums
                return copy
              }),
            }
          }),
          lastSavedAt: new Date().toISOString(),
        })),

      setClubDeployCount: (clubId, count) =>
        set((state) => ({
          clubs: state.clubs.map((c) => {
            if (c.id !== clubId) return c
            const clamped = Math.max(0, Math.min(c.members.length, Math.floor(count)))
            return {
              ...c,
              deployCount: clamped,
              customDeployedMemberIds: null,
            }
          }),
          lastSavedAt: new Date().toISOString(),
        })),

      setClubDeployedMembers: (clubId, memberIds) =>
        set((state) => ({
          clubs: state.clubs.map((c) => {
            if (c.id !== clubId) return c
            const validIds = new Set(c.members.map((m) => m.id))
            const deduped = Array.from(new Set(memberIds.filter((id) => validIds.has(id))))
            return {
              ...c,
              deployCount: deduped.length,
              customDeployedMemberIds: deduped,
            }
          }),
          lastSavedAt: new Date().toISOString(),
        })),

      setClubMemberRole: (clubId, memberId, role) => {
        const club = get().clubs.find((c) => c.id === clubId)
        if (!club || !club.members.some((m) => m.id === memberId)) {
          return { ok: false, reason: '找不到指定社團或成員' }
        }

        // Materialize current effective role assignments (custom or default top-5 by basePower)
        const currentMap: Record<string, Exclude<MemberRole, 'normal'>> = {}
        if (club.roleAssignments !== undefined) {
          for (const [id, r] of Object.entries(club.roleAssignments)) {
            if (club.members.some((m) => m.id === id)) {
              currentMap[id] = r
            }
          }
        } else {
          const ranked = rankClubMembers(club.members)
          for (const rm of ranked) {
            if (rm.role !== 'normal') {
              currentMap[rm.member.id] = rm.role
            }
          }
        }

        if (role === 'normal') {
          delete currentMap[memberId]
        } else {
          // Rule: Single role per member — cannot hold more than one of [獵影]/[破陣]/[鐵壁]
          if (currentMap[memberId] && currentMap[memberId] !== role) {
            return {
              ok: false,
              reason: '同一成員不可同時擁有多個職位，請先解除原職位後再指定',
            }
          }
          if (currentMap[memberId] === role) {
            return { ok: true }
          }
          // Rule: Role caps are immutable (hunter 2, breaker 2, bulwark 1) — must unassign existing holder first!
          const cap = role === 'bulwark' ? 1 : 2
          const currentCount = Object.values(currentMap).filter((r) => r === role).length
          if (currentCount >= cap) {
            const label = role === 'hunter' ? '獵影' : role === 'breaker' ? '破陣' : '鐵壁'
            return {
              ok: false,
              reason: `${label}職位已達上限（${cap}/${cap}），請先解除原成員職位後再指定`,
            }
          }
          currentMap[memberId] = role
        }

        set((state) => ({
          clubs: state.clubs.map((c) =>
            c.id === clubId ? { ...c, roleAssignments: currentMap } : c,
          ),
          lastSavedAt: new Date().toISOString(),
        }))
        return { ok: true }
      },

      resetClubRoles: (clubId) =>
        set((state) => ({
          clubs: state.clubs.map((c) => {
            if (c.id !== clubId) return c
            const copy = { ...c }
            delete copy.roleAssignments
            return copy
          }),
          lastSavedAt: new Date().toISOString(),
        })),

      deleteMember: (clubId, memberId) =>
        set((state) => ({
          clubs: applyLockedRankColors(
            state.clubs.map((c) => {
              if (c.id !== clubId) return c
              const nextMembers = c.members.filter((m) => m.id !== memberId)
              const nextCustomDeploy = Array.isArray(c.customDeployedMemberIds)
                ? c.customDeployedMemberIds.filter((id) => id !== memberId)
                : c.customDeployedMemberIds
              const nextRoleAssignments = c.roleAssignments
                ? Object.fromEntries(
                    Object.entries(c.roleAssignments).filter(([id]) => id !== memberId),
                  )
                : undefined
              return {
                ...c,
                members: nextMembers,
                deployCount:
                  typeof c.deployCount === 'number'
                    ? Math.min(c.deployCount, nextMembers.length)
                    : undefined,
                customDeployedMemberIds: nextCustomDeploy,
                roleAssignments: nextRoleAssignments,
              }
            }),
          ),
          lastSavedAt: new Date().toISOString(),
        })),

      scaleClub: (clubId, percentDelta) =>
        set((state) => ({
          clubs: applyLockedRankColors(
            state.clubs.map((c) => (c.id === clubId ? scaleClubPower(c, percentDelta) : c)),
          ),
          lastSavedAt: new Date().toISOString(),
        })),

      replaceClubMembers: (clubId, members) =>
        set((state) => ({
          clubs: applyLockedRankColors(
            state.clubs.map((c) =>
              c.id === clubId
                ? { ...c, members: members.slice(0, MAX_MEMBERS_PER_CLUB) }
                : c,
            ),
          ),
          lastSavedAt: new Date().toISOString(),
        })),

      batchImportClubsCsv: (clubsByName, mode) => {
        const currentClubs = get().clubs
        const entries = Array.from(clubsByName.entries())
        let updatedClubs = 0
        let totalMembers = 0

        const unmatched: [string, MemberConfig[]][] = []
        const nextClubs = currentClubs.map((c) => ({ ...c, members: [...c.members] }))
        const matchedIndices = new Set<number>()

        const normalizeName = (s: string) => localizeText(s.trim(), 'zh-TW')

        for (const [name, list] of entries) {
          const normName = normalizeName(name)
          const idx = nextClubs.findIndex(
            (c, i) => !matchedIndices.has(i) && (c.name === name || normalizeName(c.name) === normName),
          )
          if (idx >= 0) {
            matchedIndices.add(idx)
            const merged =
              mode === 'replace'
                ? list.slice(0, MAX_MEMBERS_PER_CLUB)
                : [...nextClubs[idx].members, ...list].slice(0, MAX_MEMBERS_PER_CLUB)
            nextClubs[idx].members = merged
            updatedClubs++
            totalMembers += list.length
          } else {
            unmatched.push([name, list])
          }
        }

        let slot = 0
        for (const [name, list] of unmatched) {
          while (slot < nextClubs.length && matchedIndices.has(slot)) {
            slot++
          }
          if (slot >= nextClubs.length) break
          matchedIndices.add(slot)
          nextClubs[slot].name = name
          nextClubs[slot].members =
            mode === 'replace'
              ? list.slice(0, MAX_MEMBERS_PER_CLUB)
              : [...nextClubs[slot].members, ...list].slice(0, MAX_MEMBERS_PER_CLUB)
          updatedClubs++
          totalMembers += list.length
          slot++
        }

        const lockedClubs = applyLockedRankColors(nextClubs)
        const currentClubId = get().playerControlClubId
        const currentClub = lockedClubs.find((c) => c.id === currentClubId) ?? lockedClubs[0]
        const currentMemberId = get().playerControlMemberId
        const memberStillExists = currentClub?.members.some((m) => m.id === currentMemberId)
        set({
          clubs: lockedClubs,
          playerControlClubId: currentClub?.id ?? currentClubId,
          playerControlMemberId: memberStillExists
            ? currentMemberId
            : currentClub?.members[0]?.id ?? '',
          lastSavedAt: new Date().toISOString(),
        })
        return { updatedClubs, totalMembers }
      },

      regenerateAllClubs: (preset, seed, membersPerClub = MAX_MEMBERS_PER_CLUB) => {
        const clubs = generateClubsPreset(preset, seed, membersPerClub)
        set({
          clubs,
          selectedClubId: clubs[0].id,
          playerControlClubId: clubs[0].id,
          playerControlMemberId: clubs[0].members[0]?.id ?? '',
          diplomacy: {},
          rules: { ...get().rules, rngSeed: seed },
          lastSavedAt: new Date().toISOString(),
        })
      },

      refreshClubPowersAndSeed: () => {
        const currentSeed = get().rules.rngSeed
        let nextSeed = Math.floor(Math.random() * 89999999) + 10000000
        if (nextSeed === currentSeed) {
          nextSeed = ((nextSeed + 7919) % 89999999) + 10000000
        }
        const nextClubs = randomizeClubsMemberPower(get().clubs, nextSeed)
        set((state) => ({
          clubs: nextClubs,
          rules: { ...state.rules, rngSeed: nextSeed },
          lastSavedAt: new Date().toISOString(),
        }))
        return nextSeed
      },

      updateMapTile: (q, r, updater) =>
        set((state) => ({
          mapTiles: state.mapTiles.map((t) => (t.q === q && t.r === r ? updater(t) : t)),
          lastSavedAt: new Date().toISOString(),
        })),

      saveCurrentMapAsDefault: () =>
        set((state) => ({
          savedDefaultMapTiles: state.mapTiles.map((t) => ({
            ...t,
            ...(t.building ? { building: { ...t.building } } : {}),
          })),
          lastSavedAt: new Date().toISOString(),
        })),

      loadSavedDefaultMap: () => {
        const saved = get().savedDefaultMapTiles
        if (!saved || saved.length === 0) return false
        set({
          mapTiles: saved.map((t) => ({
            ...t,
            ...(t.building ? { building: { ...t.building } } : {}),
          })),
          lastSavedAt: new Date().toISOString(),
        })
        return true
      },

      resetMapToFactory: () =>
        set({
          mapTiles: createDefaultMapTiles(),
          lastSavedAt: new Date().toISOString(),
        }),

      updateRules: (patch) =>
        set((state) => ({
          rules: { ...state.rules, ...patch },
          lastSavedAt: new Date().toISOString(),
        })),

      updateBuildingSpec: (type, patch) =>
        set((state) => ({
          rules: {
            ...state.rules,
            buildings: {
              ...state.rules.buildings,
              [type]: {
                ...state.rules.buildings[type],
                ...patch,
              },
            },
          },
          lastSavedAt: new Date().toISOString(),
        })),

      updatePvpTier: (tierId, patch) =>
        set((state) => ({
          rules: {
            ...state.rules,
            pvpWinRateTable: state.rules.pvpWinRateTable.map((t) =>
              t.id === tierId ? { ...t, ...patch } : t,
            ),
          },
          lastSavedAt: new Date().toISOString(),
        })),

      resetRules: () =>
        set({
          rules: createDefaultRules(),
          lastSavedAt: new Date().toISOString(),
        }),

      exportConfigBundle: () => ({
        schemaVersion: 1,
        title: `社團對局參數（Seed ${get().rules.rngSeed}）`,
        exportedAt: new Date().toISOString(),
        clubs: get().clubs,
        rules: get().rules,
        mapTiles: get().mapTiles,
      }),

      importConfigBundle: (raw) => {
        const res = validateConfigBundle(raw)
        if (!res.valid || !res.bundle) {
          return { ok: false, error: res.error ?? '匯入失敗' }
        }
        const mergedRules: GameRulesConfig = {
          ...createDefaultRules(),
          ...res.bundle.rules,
          buildings: {
            ...createDefaultRules().buildings,
            ...(res.bundle.rules.buildings ?? {}),
          },
        }
        set({
          clubs: res.bundle.clubs,
          rules: mergedRules,
          ...(res.bundle.mapTiles && res.bundle.mapTiles.length > 0
            ? { mapTiles: res.bundle.mapTiles }
            : {}),
          selectedClubId: res.bundle.clubs[0]?.id ?? 'club-1',
          playerControlClubId: res.bundle.clubs[0]?.id ?? 'club-1',
          playerControlMemberId: res.bundle.clubs[0]?.members[0]?.id ?? '',
          lastSavedAt: new Date().toISOString(),
        })
        return { ok: true }
      },

      resetAllToFactory: () => {
        const clubs = generateClubsPreset('tiered', 20260401, MAX_MEMBERS_PER_CLUB)
        set({
          clubs,
          rules: createDefaultRules(),
          mapTiles: createDefaultMapTiles(),
          savedDefaultMapTiles: null,
          selectedClubId: clubs[0].id,
          playerControlClubId: clubs[0].id,
          playerControlMemberId: clubs[0].members[0]?.id ?? '',
          diplomacy: {},
          attackPriorityClubIds: [],
          lastSavedAt: new Date().toISOString(),
        })
      },
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        language: state.language,
        clubs: state.clubs,
        rules: state.rules,
        mapTiles: state.mapTiles,
        savedDefaultMapTiles: state.savedDefaultMapTiles,
        selectedClubId: state.selectedClubId,
        playerControlClubId: state.playerControlClubId,
        playerControlMemberId: state.playerControlMemberId,
        diplomacy: state.diplomacy,
        attackPriorityClubIds: state.attackPriorityClubIds,
        lastSavedAt: state.lastSavedAt,
      }),
      merge: (persistedState, currentState) => {
        const merged = {
          ...currentState,
          ...(persistedState as Partial<ConfigStoreState>),
        }
        if (Array.isArray(merged.clubs) && merged.clubs.length > 0) {
          merged.clubs = applyLockedRankColors(merged.clubs)
        }
        if (Array.isArray(merged.mapTiles) && merged.mapTiles.length > 0) {
          merged.mapTiles = merged.mapTiles.map((tile) => {
            if (
              tile.q === 5 &&
              tile.r === -17 &&
              tile.terrain === 'plain' &&
              tile.region === 'southwest' &&
              !tile.building
            ) {
              return { q: 5, r: -17, terrain: 'forest', region: 'north', obstacleStyle: 'hills' }
            }
            if (
              tile.q === -4 &&
              tile.r === 10 &&
              tile.terrain === 'plain' &&
              tile.region === 'southeast' &&
              !tile.building
            ) {
              return { q: -4, r: 10, terrain: 'forest', region: 'south', obstacleStyle: 'crags' }
            }
            if (
              tile.q === 0 &&
              tile.r === 12 &&
              tile.terrain === 'plain' &&
              tile.region === 'southeast' &&
              !tile.building
            ) {
              return { q: 0, r: 12, terrain: 'forest', region: 'south', obstacleStyle: 'crags' }
            }
            if (
              tile.q === -2 &&
              tile.r === 12 &&
              tile.terrain === 'plain' &&
              tile.region === 'southeast' &&
              !tile.building
            ) {
              return { q: -2, r: 12, terrain: 'forest', region: 'south', obstacleStyle: 'crags' }
            }
            return tile
          })
        }
        return merged
      },
    },
  ),
)
