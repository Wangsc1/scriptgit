/**
 * pages/RepoTrafficPage.tsx - 仓库 Insights · Traffic 流量统计页（v2.32）
 *
 * 展示近 14 天访问量（Views）与克隆量（Clones）汇总、每日趋势条、热门来源网站与热门页面路径。
 */

import {
  HStack,
  Image,
  List,
  ProgressView,
  RoundedRectangle,
  Section,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import type { GitHubTrafficSummary } from "../types/github"
import { getRepoTrafficSummary } from "../api/githubApi"
import { SOFT_BG, groupedNavigation } from "../constants/theme"
import {
  COLOR_ACCENT,
  COLOR_GREEN,
  COLOR_LABEL,
  COLOR_ORANGE,
  COLOR_RED,
  COLOR_SECONDARY_LABEL,
} from "../constants/colors"

function shortDay(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${Number(m[2])}/${Number(m[3])}` : iso
}

function MetricCard({
  icon,
  title,
  total,
  uniques,
  fgColor,
  bgColor,
}: {
  icon: string
  title: string
  total: number | null
  uniques: number | null
  fgColor: any
  bgColor: { light: string; dark: string }
}) {
  return (
    <VStack
      alignment="leading"
      spacing={6}
      padding={{ horizontal: 12, vertical: 10 }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      background={<RoundedRectangle cornerRadius={12} fill={bgColor} />}
    >
      <HStack alignment="center" spacing={6}>
        <Image systemName={icon} font={13} fontWeight="semibold" foregroundStyle={fgColor} />
        <Text font={13} fontWeight="semibold" foregroundStyle={fgColor}>{title}</Text>
      </HStack>
      <Text font={22} fontWeight="bold" foregroundStyle={COLOR_LABEL}>
        {total === null ? "—" : String(total)}
      </Text>
      <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
        {uniques === null ? "读取失败，下拉重试" : `独立访客 ${uniques}`}
      </Text>
    </VStack>
  )
}

export function RepoTrafficPage({ fullName }: { fullName: string }) {
  const [data, setData] = useState<GitHubTrafficSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const aliveRef = useRef(true)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const summary = await getRepoTrafficSummary(fullName)
      if (aliveRef.current) setData(summary)
    } catch (e: any) {
      if (aliveRef.current) setError(String(e?.message || e))
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    aliveRef.current = true
    void load()
    return () => { aliveRef.current = false }
  }, [fullName])

  const maxView = Math.max(1, ...(data?.viewsDaily.map((d) => d.count) || [1]))
  const maxClone = Math.max(1, ...(data?.clonesDaily.map((d) => d.count) || [1]))

  return (
    <List
      navigationTitle="流量统计（近 14 天）"
      navigationBarTitleDisplayMode="inline"
      {...groupedNavigation}
      tabBarVisibility="hidden"
      refreshable={load}
    >
      {error ? (
        <Section>
          <Text foregroundStyle={COLOR_RED}>读取流量统计失败：{error}</Text>
          <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
            GitHub Traffic API 需要当前 Token 对该仓库拥有推送（push）权限。
          </Text>
        </Section>
      ) : loading || !data ? (
        <Section>
          <HStack spacing={8}>
            <ProgressView />
            <Text foregroundStyle={COLOR_SECONDARY_LABEL}>正在加载近 14 天流量数据…</Text>
          </HStack>
        </Section>
      ) : (
        <>
          <Section header={<Text>概览（近 14 天）</Text>}>
            <HStack spacing={10} padding={{ vertical: 4 }}>
              <MetricCard
                icon="eye.fill"
                title="访问量 Views"
                total={data.viewsTotal}
                uniques={data.viewsUniques}
                fgColor={COLOR_ACCENT}
                bgColor={SOFT_BG.blue}
              />
              <MetricCard
                icon="arrow.down.circle.fill"
                title="克隆量 Clones"
                total={data.clonesTotal}
                uniques={data.clonesUniques}
                fgColor={COLOR_GREEN}
                bgColor={SOFT_BG.green}
              />
            </HStack>
          </Section>

          <Section header={<Text>每日访问趋势</Text>}>
            {data.viewsTotal === null ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>读取失败，请检查权限或下拉重试</Text>
            ) : data.viewsDaily.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>近 14 天暂无访问记录</Text>
            ) : (
              data.viewsDaily.slice().reverse().map((day) => {
                const ratio = Math.max(0.04, day.count / maxView)
                const barWidth = Math.round(140 * ratio)
                return (
                  <HStack key={`v-${day.timestamp}`} alignment="center" spacing={8} padding={{ vertical: 1 }}>
                    <Text font={12} fontDesign="monospaced" foregroundStyle={COLOR_SECONDARY_LABEL} frame={{ width: 42, alignment: "leading" }}>
                      {shortDay(day.timestamp)}
                    </Text>
                    <ZStack alignment="leading" frame={{ width: 140, height: 8 }}>
                      <RoundedRectangle cornerRadius={4} fill={SOFT_BG.pillIdle} frame={{ width: 140, height: 8 }} />
                      <RoundedRectangle cornerRadius={4} fill={COLOR_ACCENT} frame={{ width: barWidth, height: 8 }} />
                    </ZStack>
                    <Spacer />
                    <Text font={12} foregroundStyle={COLOR_LABEL}>
                      {day.count}（{day.uniques} 独立）
                    </Text>
                  </HStack>
                )
              })
            )}
          </Section>

          <Section header={<Text>每日克隆趋势</Text>}>
            {data.clonesTotal === null ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>读取失败，请检查权限或下拉重试</Text>
            ) : data.clonesDaily.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>近 14 天暂无克隆记录</Text>
            ) : (
              data.clonesDaily.slice().reverse().map((day) => {
                const ratio = Math.max(0.04, day.count / maxClone)
                const barWidth = Math.round(140 * ratio)
                return (
                  <HStack key={`c-${day.timestamp}`} alignment="center" spacing={8} padding={{ vertical: 1 }}>
                    <Text font={12} fontDesign="monospaced" foregroundStyle={COLOR_SECONDARY_LABEL} frame={{ width: 42, alignment: "leading" }}>
                      {shortDay(day.timestamp)}
                    </Text>
                    <ZStack alignment="leading" frame={{ width: 140, height: 8 }}>
                      <RoundedRectangle cornerRadius={4} fill={SOFT_BG.pillIdle} frame={{ width: 140, height: 8 }} />
                      <RoundedRectangle cornerRadius={4} fill={COLOR_GREEN} frame={{ width: barWidth, height: 8 }} />
                    </ZStack>
                    <Spacer />
                    <Text font={12} foregroundStyle={COLOR_LABEL}>
                      {day.count}（{day.uniques} 独立）
                    </Text>
                  </HStack>
                )
              })
            )}
          </Section>

          <Section header={<Text>热门来源网站（Top Referrers）</Text>}>
            {data.referrersUnavailable ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>读取失败，请检查权限或下拉重试</Text>
            ) : data.referrers.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无来源数据</Text>
            ) : (
              data.referrers.map((r) => (
                <HStack key={r.referrer} alignment="center" spacing={8}>
                  <Image systemName="globe" font={13} foregroundStyle={COLOR_ORANGE} />
                  <Text font={14} foregroundStyle={COLOR_LABEL} lineLimit={1}>{r.referrer}</Text>
                  <Spacer />
                  <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                    {r.count} 次 · {r.uniques} 人
                  </Text>
                </HStack>
              ))
            )}
          </Section>

          <Section header={<Text>热门访问内容（Popular Content）</Text>}>
            {data.pathsUnavailable ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>读取失败，请检查权限或下拉重试</Text>
            ) : data.paths.length === 0 ? (
              <Text foregroundStyle={COLOR_SECONDARY_LABEL}>暂无热门路径数据</Text>
            ) : (
              data.paths.map((p) => (
                <VStack key={p.path} alignment="leading" spacing={2} padding={{ vertical: 2 }}>
                  <Text font={14} foregroundStyle={COLOR_LABEL} lineLimit={1}>{p.path}</Text>
                  <HStack alignment="center" spacing={8}>
                    <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL} lineLimit={1}>{p.title}</Text>
                    <Spacer />
                    <Text font={12} foregroundStyle={COLOR_SECONDARY_LABEL}>
                      {p.count} 次 · {p.uniques} 人
                    </Text>
                  </HStack>
                </VStack>
              ))
            )}
          </Section>
        </>
      )}
    </List>
  )
}
