import type { DataTableColumn } from "$lib/components/DataTable";
import type { ViewsTableState } from "./views-table-state";

export const VIEWS_TABLE_COLUMNS: DataTableColumn[] = [
  { id: "view", title: "View", className: "w-[46%]", sortable: true },
  { id: "updated", title: "Updated", className: "w-[24%]", sortable: true },
  { id: "entry", title: "Entry", className: "w-[14%]", sortable: true },
  { id: "actions", title: "Actions", className: "w-[16%] text-right" },
];

export const VIEWS_SORT_BY_COLUMN: Record<string, ViewsTableState["sortBy"]> = {
  view: "name",
  updated: "updated_at",
  entry: "is_entry_point",
};
