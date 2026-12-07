"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Badge } from "@/components/arc/badge/badge";
import { SearchField } from "@/components/arc/search-field/search-field";
import { SortableDataTable, type DataColumn } from "@/components/arc/sortable-data-table/sortable-data-table";
import type { DemoPatient } from "@/lib/demo-data";
import styles from "./list.module.css";

type Row = DemoPatient & Record<string, unknown>;

export function PatientsTable({ patients }: { patients: DemoPatient[] }) {
  const t = useTranslations();
  const format = useFormatter();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const rows = (patients as Row[]).filter((p) => !needle || p.name.toLowerCase().includes(needle) || p.phone.includes(needle));

  const columns: DataColumn<Row>[] = [
    {
      key: "name",
      label: t("patients.columns.name"),
      sortable: true,
      render: (value) => (
        <span className={styles.person}>
          <Avatar name={value as string} size="sm" />
          {value as string}
        </span>
      ),
    },
    { key: "phone", label: t("patients.columns.phone"), render: (value) => <span className={styles.phone}>{value as string}</span> },
    { key: "visits", label: t("patients.columns.visits"), sortable: true, numeric: true },
    { key: "noShows", label: t("patients.columns.noShows"), sortable: true, numeric: true },
    {
      key: "whatsappConsent",
      label: t("patients.columns.whatsapp"),
      render: (value) => <Badge tone={value ? "success" : "neutral"}>{value ? t("patients.consent.yes") : t("patients.consent.no")}</Badge>,
    },
    {
      key: "lastVisitAt",
      label: t("patients.columns.lastVisit"),
      sortable: true,
      numeric: false,
      render: (value) => (value ? format.dateTime(new Date(value as number), { dateStyle: "medium" }) : t("patients.never")),
    },
  ];

  return (
    <>
      <h1 className={styles.title}>{t("patients.title")}</h1>
      <div className={styles.toolbar}>
        <SearchField label={t("patients.search")} clearLabel={t("table.clearSearch")} value={query} onValueChange={setQuery} />
      </div>
      <div className={styles.card}>
        <div className={styles.scroll}>
          <SortableDataTable
            rows={rows}
            columns={columns}
            rowKey="id"
            caption={t("patients.title")}
            emptyMessage={t("patients.empty")}
            defaultSort={{ key: "name", direction: "asc" }}
            sortLabel={(label, direction) => t("table.sortBy", { label, direction: direction ?? "none" })}
          />
        </div>
      </div>
    </>
  );
}
