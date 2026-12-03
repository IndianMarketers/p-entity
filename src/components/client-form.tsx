"use client";
import { useState } from "react";
import { Button, Field, Input, Select, Textarea } from "./ui";

export interface ClientFormValue {
  name: string;
  websiteUrl: string;
  industryId: string | null;
  industryLabel: string;
  primaryOfferings: string;
  businessObjective: string;
  targetAudience: string;
  subIndustry: string;
  businessDescription: string;
  geographicMarket: string;
  primaryLanguage: string;
  country: string;
  targetPageTypes: string;
  businessPriorities: string;
  excludedOfferings: string;
  contentRestrictions: string;
  competitorInfo: string;
  additionalInstructions: string;
}

export const EMPTY_CLIENT: ClientFormValue = {
  name: "",
  websiteUrl: "",
  industryId: null,
  industryLabel: "",
  primaryOfferings: "",
  businessObjective: "",
  targetAudience: "Not yet defined",
  subIndustry: "",
  businessDescription: "",
  geographicMarket: "",
  primaryLanguage: "English",
  country: "India",
  targetPageTypes: "",
  businessPriorities: "",
  excludedOfferings: "",
  contentRestrictions: "",
  competitorInfo: "",
  additionalInstructions: "",
};

export function ClientForm({ initial, industries, onSubmit, submitLabel, busy }: { initial: ClientFormValue; industries: Array<{ id: string; name: string }>; onSubmit: (v: ClientFormValue) => void; submitLabel: string; busy?: boolean }) {
  const [v, setV] = useState<ClientFormValue>(initial);
  const set = (k: keyof ClientFormValue) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ ...v, industryId: v.industryId || null });
      }}
      className="space-y-4"
    >
      <div className="text-xs font-semibold text-slate-500 uppercase">Required</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Client name" required>
          <Input required value={v.name} onChange={set("name")} />
        </Field>
        <Field label="Website URL" required hint="(public https URL)">
          <Input required type="url" placeholder="https://" value={v.websiteUrl} onChange={set("websiteUrl")} />
        </Field>
        <Field label="Industry" required hint="(reusable industry configuration)">
          <Select value={v.industryId ?? ""} onChange={(e) => setV({ ...v, industryId: e.target.value || null })}>
            <option value="">Other / not listed (enter label below)</option>
            {industries.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </Select>
          {!v.industryId && <Input className="mt-1.5" placeholder="Industry label" value={v.industryLabel} onChange={set("industryLabel")} required />}
        </Field>
        <Field label="Primary products or services" required>
          <Input required value={v.primaryOfferings} onChange={set("primaryOfferings")} />
        </Field>
        <Field label="Business objective" required>
          <Textarea required value={v.businessObjective} onChange={set("businessObjective")} className="min-h-[56px]" />
        </Field>
        <Field label="Target / research audience" required hint='("Not yet defined" allowed)'>
          <Textarea required value={v.targetAudience} onChange={set("targetAudience")} className="min-h-[56px]" />
        </Field>
      </div>
      <details className="rounded-md border border-slate-200 p-3 dark:border-slate-700" open={!!initial.name}>
        <summary className="cursor-pointer text-xs font-semibold text-slate-500 uppercase">Additional details</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Sub-industry">
            <Input value={v.subIndustry} onChange={set("subIndustry")} />
          </Field>
          <Field label="Geographic market">
            <Input value={v.geographicMarket} onChange={set("geographicMarket")} />
          </Field>
          <Field label="Country">
            <Input value={v.country} onChange={set("country")} />
          </Field>
          <Field label="Primary language">
            <Input value={v.primaryLanguage} onChange={set("primaryLanguage")} />
          </Field>
          <Field label="Business description" className="sm:col-span-2">
            <Textarea value={v.businessDescription} onChange={set("businessDescription")} />
          </Field>
          <Field label="Target page types">
            <Input value={v.targetPageTypes} onChange={set("targetPageTypes")} placeholder="City pages, project pages ..." />
          </Field>
          <Field label="Business priorities">
            <Input value={v.businessPriorities} onChange={set("businessPriorities")} />
          </Field>
          <Field label="Products or services to exclude">
            <Textarea value={v.excludedOfferings} onChange={set("excludedOfferings")} className="min-h-[56px]" />
          </Field>
          <Field label="Content restrictions">
            <Textarea value={v.contentRestrictions} onChange={set("contentRestrictions")} className="min-h-[56px]" />
          </Field>
          <Field label="Competitor information">
            <Textarea value={v.competitorInfo} onChange={set("competitorInfo")} className="min-h-[56px]" />
          </Field>
          <Field label="Additional instructions">
            <Textarea value={v.additionalInstructions} onChange={set("additionalInstructions")} className="min-h-[56px]" />
          </Field>
        </div>
      </details>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
