"use client";
import { useState } from "react";
import { Button, Field, Input, Select, Textarea } from "./ui";

export const PROJECT_TYPES: Array<[string, string]> = [
  ["geography", "City / destination"],
  ["locality", "Locality / micro-market"],
  ["outlet", "Outlet"],
  ["product_category", "Product category"],
  ["service_category", "Service category"],
  ["audience_segment", "Audience segment"],
  ["investment_objective", "Investment objective"],
  ["business_vertical", "Business vertical"],
  ["landing_page", "Commercial landing page"],
  ["custom", "Custom business context"],
];
const GEO = new Set(["geography", "locality", "outlet"]);

export interface ProjectFormValue {
  name: string;
  projectType: string;
  description: string;
  country: string;
  state: string;
  city: string;
  locality: string;
  productCategory: string;
  serviceCategory: string;
  audienceType: string;
  useCase: string;
  targetUrl: string;
  businessPriorities: string;
  existingResearch: string;
}
export const EMPTY_PROJECT: ProjectFormValue = {
  name: "",
  projectType: "geography",
  description: "",
  country: "India",
  state: "",
  city: "",
  locality: "",
  productCategory: "",
  serviceCategory: "",
  audienceType: "",
  useCase: "",
  targetUrl: "",
  businessPriorities: "",
  existingResearch: "",
};

export function ProjectForm({ initial, onSubmit, submitLabel, busy }: { initial: ProjectFormValue; onSubmit: (v: ProjectFormValue) => void; submitLabel: string; busy?: boolean }) {
  const [v, setV] = useState(initial);
  const set = (k: keyof ProjectFormValue) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  const geo = GEO.has(v.projectType);
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(v);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Project name" required>
          <Input required value={v.name} onChange={set("name")} />
        </Field>
        <Field label="Project type" required hint="(projects need not be geographical)">
          <Select value={v.projectType} onChange={set("projectType")}>
            {PROJECT_TYPES.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        {geo ? (
          <>
            <Field label="Country">
              <Input value={v.country} onChange={set("country")} />
            </Field>
            <Field label="State">
              <Input value={v.state} onChange={set("state")} />
            </Field>
            <Field label="City / destination">
              <Input value={v.city} onChange={set("city")} />
            </Field>
            <Field label="Locality / micro-market">
              <Input value={v.locality} onChange={set("locality")} />
            </Field>
          </>
        ) : (
          <>
            <Field label="Product category">
              <Input value={v.productCategory} onChange={set("productCategory")} />
            </Field>
            <Field label="Service category">
              <Input value={v.serviceCategory} onChange={set("serviceCategory")} />
            </Field>
            <Field label="Audience type">
              <Input value={v.audienceType} onChange={set("audienceType")} />
            </Field>
            <Field label="Use case">
              <Input value={v.useCase} onChange={set("useCase")} />
            </Field>
          </>
        )}
        <Field label={geo ? "Target page URL" : "Commercial destination URL"} hint="(only provided / verified URLs)">
          <Input type="url" placeholder="https://" value={v.targetUrl} onChange={set("targetUrl")} />
        </Field>
        <Field label="Business priorities">
          <Input value={v.businessPriorities} onChange={set("businessPriorities")} />
        </Field>
        <Field label="Description / business context" className="sm:col-span-2">
          <Textarea value={v.description} onChange={set("description")} />
        </Field>
        <Field label="Existing research (optional)" className="sm:col-span-2" hint="(treated as unverified source text)">
          <Textarea value={v.existingResearch} onChange={set("existingResearch")} />
        </Field>
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
