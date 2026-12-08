"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { SearchField } from "@/components/arc/search-field/search-field";
import { SortableDataTable, type DataColumn } from "@/components/arc/sortable-data-table/sortable-data-table";
import type { AppointmentStatus, AppointmentView } from "@/lib/views";
import { Link } from "@/i18n/navigation";
import { StatusBadge } from "./status";
import styles from "./list.module.css";

type Row = AppointmentView & Record<string, unknown>;

export function AppointmentsTable({ appointments }: { appointments: AppointmentView[] }) {
  const t = useTranslations();
  const format = useFormatter();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const rows = (appointments as Row[]).filter((a) => !needle || a.patient.toLowerCase().includes(needle) || a.phone.includes(needle));

  const columns: DataColumn<Row>[] = [
    {
      key: "startAt",
      label: t("appointments.columns.when"),
      sortable: true,
      numeric: false,
      render: (value) => format.dateTime(new Date(value as number), { dateStyle: "medium", timeStyle: "short" }),
    },
    {
      key: "patient",
      label: t("appointments.columns.patient"),
      sortable: true,
      render: (value, row) => <Link href={`/dashboard/appointments/${row.id}`}>{value as string}</Link>,
    },
    { key: "service", label: t("appointments.columns.service"), sortable: true },
    {
      key: "status",
      label: t("appointments.columns.status"),
      sortable: true,
      render: (value) => <StatusBadge status={value as AppointmentStatus} />,
    },
    { key: "source", label: t("appointments.columns.source"), sortable: true, render: (value) => t(`source.${value as Row["source"]}`) },
  ];

  return (
    <>
      <h1 className={styles.title}>{t("appointments.title")}</h1>
      <div className={styles.toolbar}>
        <SearchField label={t("appointments.search")} clearLabel={t("table.clearSearch")} value={query} onValueChange={setQuery} />
      </div>
      <div className={styles.card}>
        <div className={styles.scroll}>
          <SortableDataTable
            rows={rows}
            columns={columns}
            rowKey="id"
            caption={t("appointments.title")}
            emptyMessage={t("appointments.empty")}
            defaultSort={{ key: "startAt", direction: "desc" }}
            sortLabel={(label, direction) => t("table.sortBy", { label, direction: direction ?? "none" })}
          />
        </div>
      </div>
    </>
  );
}
