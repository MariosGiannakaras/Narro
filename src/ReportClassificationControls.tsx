import type { ReportClassificationOptions, ReportClassifiedTime } from "./reportsApi";
export type ClassificationControlsProps = {
  options: ReportClassificationOptions; tagIds: string[]; folderIds: string[];
  onTags?: (ids: string[]) => void; onFolders?: (ids: string[]) => void;
};
const toggle = (ids:string[], id:string) => ids.includes(id) ? ids.filter(x=>x!==id) : [...ids,id];
export function ClassificationControls({options, tagIds, folderIds, onTags, onFolders}: ClassificationControlsProps) {
  const name = (id:string, rows:{id:string;name:string}[]) => rows.find(row=>row.id===id)?.name ?? "Unavailable ("+id+")";
  return <section className="reports-classification" aria-label="Report classification filters">
    <p>Tags: {tagIds.length ? tagIds.map(id=>name(id,options.tags)).join(", ") : "All"} · Folders: {folderIds.length ? folderIds.map(id=>name(id,options.folders)).join(", ") : "All"}</p>
    <details><summary>Filter by Tags and folders</summary>
      <p>Any selected Tag, any selected folder; combined with list and date filters. Current classification applies to past work too. Untagged entries do not match a Tag filter.</p>
      <div className="reports-classification__choices">
        <fieldset><legend>Tags</legend><button type="button" onClick={()=>onTags?.([])} disabled={!tagIds.length}>All Tags</button>
          {options.tags.map(row=><label key={row.id}><input type="checkbox" data-report-scope-tag={row.id} checked={tagIds.includes(row.id)} onChange={()=>onTags?.(toggle(tagIds,row.id))}/>{row.name}</label>)}
          {!options.tags.length ? <p>No Tags.</p> : null}
        </fieldset>
        <fieldset><legend>Folders</legend><button type="button" onClick={()=>onFolders?.([])} disabled={!folderIds.length}>All folders</button>
          {options.folders.map(row=><label key={row.id}><input type="checkbox" checked={folderIds.includes(row.id)} onChange={()=>onFolders?.(toggle(folderIds,row.id))}/>{row.name}</label>)}
          {!options.folders.length ? <p>No folders.</p> : null}
        </fieldset>
      </div>
    </details>
  </section>;
}
export function ClassifiedTimePanel({time}:{time:ReportClassifiedTime}) {
  return <section className="reports-overview__panel reports-classified-time" aria-label="Time by Tag and folder" data-report-classified-time="true">
    <h2>Time by Tag and folder</h2>
    <p>Recorded work, before dated corrections. Each Tag receives the full session credit; Tag groups can overlap and must not be added for a general total. Current Tag and folder membership reclassifies past work.</p>
    <h3>Time by Tag</h3>{time.tags.length?<dl>{time.tags.map(row=><div key={row.id??"untagged"} style={{display:"contents"}} data-report-classified-tag={row.id??"untagged"}><dt>{row.name}</dt><dd>{row.workSeconds} s</dd></div>)}</dl>:<p>No recorded work.</p>}
    <h3>Time by folder</h3>{time.folders.length?<dl>{time.folders.map(row=><div key={row.id??"root"} style={{display:"contents"}}><dt>{row.name}</dt><dd>{row.workSeconds} s</dd></div>)}</dl>:<p>No recorded work.</p>}
  </section>;
}
