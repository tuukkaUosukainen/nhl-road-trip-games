import { useEffect, useMemo, useState } from 'react'
import { TEAM_INFO, type TeamInfo } from './data/arenas'

type ApiGame = {
  id: number
  startTimeUTC?: string
  homeTeam: { abbrev: string }
  awayTeam: { abbrev: string }
}

type ScheduleDay = {
  date: string
  games: ApiGame[]
}

type ApiResponse = {
  gameWeek?: ScheduleDay[]
}

type ParsedGame = {
  id: number
  date: Date
  home: string
  away: string
}

type TeamGame = {
  date: Date
  type: 'home' | 'away'
  opponent: string
  location: string
}

type RoadTrip = {
  team: string
  tripLength: number
  gamesPlayed: number
  gamesRemaining: number
  milesTraveled: number
  milesToGo: number
  totalMiles: number
  cities: string[]
}

type SortOption = 'games' | 'miles'

const today = new Date()

const startOfDay = (date: Date) => {
  const copy = new Date(date)
  copy.setHours(0, 0, 0, 0)
  return copy
}

const startOfToday = startOfDay(today)

const formatDate = (date: Date) => date.toISOString().split('T')[0]

const addDays = (date: Date, days: number) => {
  const copy = new Date(date)
  copy.setDate(copy.getDate() + days)
  return copy
}

const haversineMiles = (from: TeamInfo, to: TeamInfo) => {
  const R = 3958.8 // Earth radius in miles
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(to.lat - from.lat)
  const dLon = toRad(to.lng - from.lng)
  const lat1 = toRad(from.lat)
  const lat2 = toRad(to.lat)

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.sin(dLon / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

const sumLegs = (points: TeamInfo[]) => {
  let total = 0
  for (let i = 0; i < points.length - 1; i += 1) {
    total += haversineMiles(points[i], points[i + 1])
  }
  return total
}

const buildRoadTrips = (games: ParsedGame[]): RoadTrip[] => {
  const scheduleByTeam: Record<string, TeamGame[]> = {}

  games.forEach((game) => {
    const { home, away, date } = game

    scheduleByTeam[home] = scheduleByTeam[home] ?? []
    scheduleByTeam[away] = scheduleByTeam[away] ?? []

    scheduleByTeam[home].push({
      date,
      type: 'home',
      opponent: away,
      location: home,
    })

    scheduleByTeam[away].push({
      date,
      type: 'away',
      opponent: home,
      location: home,
    })
  })

  Object.values(scheduleByTeam).forEach((gamesForTeam) => {
    gamesForTeam.sort((a, b) => a.date.getTime() - b.date.getTime())
  })

  const trips: RoadTrip[] = []

  Object.entries(scheduleByTeam).forEach(([team, schedule]) => {
    let current: TeamGame[] = []

    const finalizeSequence = () => {
      if (current.length < 2) {
        current = []
        return
      }

      const hasUpcoming = current.some((g) => g.date >= startOfToday)
      if (!hasUpcoming) {
        current = []
        return
      }

      const homeInfo = TEAM_INFO[team]
      if (!homeInfo) {
        current = []
        return
      }

      const awayInfos = current.map((g) => TEAM_INFO[g.location])
      if (awayInfos.some((info) => !info)) {
        current = []
        return
      }

      const gamesPlayed = current.filter((g) => g.date < startOfToday).length
      const gamesRemaining = current.length - gamesPlayed

      const points = [homeInfo, ...awayInfos, homeInfo]
      const totalMiles = sumLegs(points)

      let milesTraveled = 0
      if (gamesPlayed > 0) {
        const traveledPoints = [homeInfo, ...awayInfos.slice(0, gamesPlayed)]
        milesTraveled = sumLegs(traveledPoints)
      }

      const remainingPoints =
        gamesPlayed > 0
          ? [
              awayInfos[gamesPlayed - 1],
              ...awayInfos.slice(gamesPlayed),
              homeInfo,
            ]
          : [homeInfo, ...awayInfos, homeInfo]

      const milesToGo = sumLegs(remainingPoints)

      const cityList = awayInfos.map((info, idx) => {
        const opp = current[idx]?.location ?? ''
        return `${info.city} (${opp})`
      })

      trips.push({
        team,
        tripLength: current.length,
        gamesPlayed,
        gamesRemaining,
        milesTraveled,
        milesToGo,
        totalMiles,
        cities: cityList,
      })

      current = []
    }

    schedule.forEach((game) => {
      if (game.type === 'away') {
        current.push(game)
      } else {
        finalizeSequence()
      }
    })

    finalizeSequence()
  })

  return trips
}

const fetchSchedule = async (date: string): Promise<ApiResponse> => {
  const res = await fetch(`/api/v1/schedule/${date}`)
  if (!res.ok) {
    throw new Error(`Failed to load schedule for ${date}`)
  }
  return res.json()
}

function App() {
  const [trips, setTrips] = useState<RoadTrip[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [sortBy, setSortBy] = useState<SortOption>('games')

  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true)
        setError(null)

        const startDate = startOfDay(addDays(today, -7))
        const endDate = startOfDay(addDays(today, 14))

        const dates: string[] = []
        const cursor = new Date(startDate)
        while (cursor <= endDate) {
          dates.push(formatDate(cursor))
          cursor.setDate(cursor.getDate() + 1)
        }

        const responses = await Promise.allSettled(
          dates.map((d) => fetchSchedule(d)),
        )

        const seen = new Set<number>()
        const parsed: ParsedGame[] = []

        responses.forEach((result) => {
          if (result.status !== 'fulfilled') return
          const data = result.value
          data.gameWeek?.forEach((day) => {
            day.games.forEach((game) => {
              if (seen.has(game.id)) return
              if (!game.startTimeUTC) return

              const gameDate = new Date(game.startTimeUTC)
              if (gameDate < startDate || gameDate >= addDays(endDate, 1)) return

              seen.add(game.id)
              parsed.push({
                id: game.id,
                date: gameDate,
                home: game.homeTeam.abbrev,
                away: game.awayTeam.abbrev,
              })
            })
          })
        })

        setTrips(buildRoadTrips(parsed))
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Something went wrong')
      } finally {
        setLoading(false)
      }
    }

    load()
  }, [])

  const sortedTrips = useMemo(() => {
    const copy = [...trips]
    copy.sort((a, b) => {
      if (sortBy === 'miles') {
        return b.totalMiles - a.totalMiles
      }
      if (b.tripLength === a.tripLength) {
        return b.totalMiles - a.totalMiles
      }
      return b.tripLength - a.tripLength
    })
    return copy
  }, [trips, sortBy])

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100">
      <div className="mx-auto max-w-6xl px-4 py-10">
        <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.2em] text-slate-400">
              NHL Road Trip Tracker
            </p>
            <h1 className="text-3xl font-semibold text-white sm:text-4xl">
              Who is living out of a suitcase?
            </h1>
            <p className="mt-2 text-sm text-slate-400">
              Showing teams on 2+ game road trips that are active today or in
              the coming days.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-sm text-slate-400">Sort by</label>
            <select
              className="rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 shadow-sm outline-none focus:border-blue-500"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
            >
              <option value="games">Trip length</option>
              <option value="miles">Miles traveled</option>
            </select>
          </div>
        </header>

        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950/60 shadow-2xl shadow-blue-500/10 backdrop-blur">
          {loading && (
            <div className="flex items-center justify-center py-16 text-slate-300">
              Loading road trips...
            </div>
          )}

          {error && (
            <div className="p-6 text-sm text-red-300">
              Failed to load schedule: {error}
            </div>
          )}

          {!loading && !error && sortedTrips.length === 0 && (
            <div className="p-6 text-sm text-slate-300">
              No active road trips found in the current window.
            </div>
          )}

          {!loading && !error && sortedTrips.length > 0 && (
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse">
                <thead className="bg-slate-900/70 text-left text-xs uppercase tracking-[0.18em] text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Team</th>
                    <th className="px-4 py-3 font-medium">Trip length</th>
                    <th className="px-4 py-3 font-medium">Games played</th>
                    <th className="px-4 py-3 font-medium">Games remaining</th>
                    <th className="px-4 py-3 font-medium">Miles traveled</th>
                    <th className="px-4 py-3 font-medium">Miles to go</th>
                    <th className="px-4 py-3 font-medium">Cities</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-sm">
                  {sortedTrips.map((trip) => (
                    <tr
                      key={`${trip.team}-${trip.cities.join('-')}`}
                      className="hover:bg-slate-900/80"
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-semibold text-white">
                        {trip.team}
                      </td>
                      <td className="px-4 py-3">{trip.tripLength}</td>
                      <td className="px-4 py-3 text-green-300">
                        {trip.gamesPlayed}
                      </td>
                      <td className="px-4 py-3 text-amber-300">
                        {trip.gamesRemaining}
                      </td>
                      <td className="px-4 py-3">
                        {Math.round(trip.milesTraveled).toLocaleString()} mi
                      </td>
                      <td className="px-4 py-3">
                        {Math.round(trip.milesToGo).toLocaleString()} mi
                      </td>
                      <td className="px-4 py-3 text-slate-200">
                        {trip.cities.join(' → ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default App
