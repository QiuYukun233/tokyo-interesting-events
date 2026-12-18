"use client";

import { useMemo, useState } from "react";
import eventData from "../../data/events.json";
import { SiteNav, PageHead } from "../_components/site-nav";
import { dateBlock } from "../../lib/card-art.mjs";

type EventItem = {
  id: string;
  title: string;
  titleZh: string;
  place: string;
  time: string;
  price: string;
  startDate: string;
  vibe: string;
  color: string;
  symbol?: string;
  sourceUrl: string;
  why?: string;
  blurb?: string;
  imageUrl?: string;
  changeType?: "opening" | "closing" | "new-format" | string;
  attribution?: string;
};

const events = eventData.events as EventItem[];
const filters = ["全部", "限时活动", "艺术现场", "店铺动态"] as const;

function matches(event: EventItem, filter: (typeof filters)[number]) {
  if (filter === "全部") return true;
  if (filter === "店铺动态") return Boolean(event.changeType);
  if (filter === "艺术现场") return /艺术|展|museum|art/i.test(`${event.vibe} ${event.title} ${event.titleZh}`);
  return !event.changeType;
}

function changeLabel(changeType?: string) {
  if (changeType === "opening") return "新开店";
  if (changeType === "closing") return "即将闭店";
  if (changeType === "new-format") return "新业态";
  return null;
}

// The same card as the home page's shortlist (app/page.tsx), so the full list
// reads as "more of those", plus the two things only this page carries: the
// editor's reason and the shop-change stamp.
export default function EventPoolPage() {
  const [filter, setFilter] = useState<(typeof filters)[number]>("全部");
  const visible = useMemo(() => events.filter((event) => matches(event, filter)), [filter]);

  return (
    <main className="tk-page tk-page-wide">
      <SiteNav current="pool" />
      <PageHead kicker="DISCOVERY POOL · TOKYO" title="全部" accent="活动" count={events.length} glyph="●">
        首页只挑了最热的几条，这里是全部。喜欢的，去探索队列里判断，会留进你的想去清单。
      </PageHead>

      <div className="filters" aria-label="活动筛选">
        {filters.map((item) => (
          <button key={item} className={filter === item ? "active" : ""} onClick={() => setFilter(item)}>
            {item}
          </button>
        ))}
      </div>

      {visible.length === 0 ? <div className="empty"><b>这格暂时空着。</b><span>换个筛选看看。</span></div> : null}
      <section className="event-grid" aria-live="polite">
        {visible.map((event) => {
          const shopLabel = changeLabel(event.changeType);
          const when = dateBlock(event.startDate);
          return (
            <article className="event-card" key={event.id}>
              <div
                className="event-art"
                style={{
                  backgroundColor: event.color,
                  backgroundImage: event.imageUrl
                    ? `linear-gradient(180deg, rgba(10,10,10,.06), rgba(10,10,10,.7)), url("${event.imageUrl}")`
                    : undefined,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                }}
              >
                {when ? <div className="date-block"><b>{when.date}</b><span>{when.dow}</span></div> : null}
                <span className="art-word">TOKYO<br />ODDITY</span>
                {event.imageUrl ? null : <span className="art-icon" aria-hidden="true">{event.symbol ?? "●"}</span>}
              </div>
              <div className="event-body">
                <span className="vibe">{event.vibe}</span>
                {shopLabel ? <span className="tk-stamp tk-stamp-red ml-2">{shopLabel}</span> : null}
                <h3 lang="ja">{event.title}</h3>
                <p className="event-zh">{event.titleZh !== event.title ? event.titleZh : ""}</p>
                {event.blurb ? <p className="event-blurb">{event.blurb}</p> : null}
                {event.why ? <p className="tk-note tk-note-hot mb-4 text-sm"><b className="tk-why-label">值得去</b>{event.why}</p> : null}
                <dl>
                  <div><dt>地点</dt><dd>{event.place}</dd></div>
                  <div><dt>时间</dt><dd>{event.time}</dd></div>
                  <div><dt>费用</dt><dd>{event.price}</dd></div>
                </dl>
                <a className="source-link" href={event.sourceUrl} target="_blank" rel="noreferrer">
                  {event.attribution ? `${event.attribution}报道` : "查看主办方页面"} ↗︎
                </a>
                <a className="queue-card-link" href="/queue">在探索队列里判断 ↗︎</a>
              </div>
            </article>
          );
        })}
      </section>
    </main>
  );
}
