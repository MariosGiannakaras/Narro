import { Popover } from "./overlayPrimitives";
import { filterCount, filterGroups, groups, toggleFilter, type BoardFilters } from "./boardFilters";
import type { Tag } from "./tagDraft";

export function BoardFilterPicker({ filters, tags, counts, matches, total, change }: {
  filters: BoardFilters;
  tags: Map<string, Tag>;
  counts: Map<string, number>;
  matches: number;
  total: number;
  change: (next: BoardFilters) => void;
}) {
  const active = filterCount(filters);
  const tagIds = [...new Set([...tags.keys(), ...(filters.Tags ?? [])])];
  return <div className="board-filters">
    <Popover triggerLabel={`Filters, ${active} active`} ariaLabel="Filter tasks"
      trigger={<><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor"
        fill="none" strokeWidth="1.5"><path d="M1 3h14M3 8h10M6 13h4" /></svg>Filters{active > 0 && <b>{active}</b>}</>}>
      <div className="board-filters__heading">
        <strong role="status" className="board-filters__count">{matches} / {total} tasks</strong>
        <button type="button" className="board-filters__clear motion-interactive" disabled={active === 0} onClick={() => change({})}>Clear filters</button>
      </div>
      {groups.map(group => <fieldset key={group}>
        <legend>{group}</legend>
        {group === "Dates" && <small>Overdue uses Deadline. No date means no Do Date, even with a Deadline.</small>}
        {group === "Tags" && !tagIds.length && <small>No tags in this view</small>}
        {(group === "Tags" ? tagIds : filterGroups[group]).map(value => {
          const tag = group === "Tags" ? tags.get(value) : undefined;
          const label = group !== "Tags" ? value : tag ? [tag.emoji, tag.name].filter(Boolean).join(" ") : "Unavailable tag";
          return <label key={value} data-filter-group={group} data-filter-value={value}>
            <input type="checkbox" checked={filters[group]?.includes(value) ?? false}
              onChange={() => change(toggleFilter(filters, group, value))} />
            <span className="board-filters__label">{label}</span><span className="board-filters__option-count">{counts.get(group + ":" + value) ?? 0}</span>
          </label>;
        })}
      </fieldset>)}
    </Popover>
  </div>;
}
