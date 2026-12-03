CREATE TABLE "ai_generation_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"client_id" text,
	"project_id" text,
	"operation" text NOT NULL,
	"mode" text DEFAULT 'missing_only' NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"total_records" integer DEFAULT 0 NOT NULL,
	"processed_records" integer DEFAULT 0 NOT NULL,
	"successful_records" integer DEFAULT 0 NOT NULL,
	"failed_records" integer DEFAULT 0 NOT NULL,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"batch_size" integer DEFAULT 20 NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"input_version" text DEFAULT '' NOT NULL,
	"error_log" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"provider" text DEFAULT '' NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"cancel_requested" boolean DEFAULT false NOT NULL,
	"locked_by" text,
	"locked_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_job_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"job_id" text NOT NULL,
	"batch_index" integer NOT NULL,
	"record_ids" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"input_hash" text DEFAULT '' NOT NULL,
	"applied_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_response_cache" (
	"input_hash" text PRIMARY KEY NOT NULL,
	"operation" text NOT NULL,
	"prompt_version" text NOT NULL,
	"output" jsonb NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_usage_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"job_id" text,
	"operation" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"success" boolean NOT NULL,
	"cached" boolean DEFAULT false NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "application_settings" (
	"workspace_id" text NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_settings_workspace_id_key_pk" PRIMARY KEY("workspace_id","key")
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text,
	"action" text NOT NULL,
	"entity_type" text DEFAULT '' NOT NULL,
	"entity_id" text DEFAULT '' NOT NULL,
	"client_id" text,
	"project_id" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "business_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"data" jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text
);
--> statement-breakpoint
CREATE TABLE "client_access" (
	"client_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'editor' NOT NULL,
	CONSTRAINT "client_access_client_id_user_id_pk" PRIMARY KEY("client_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "client_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"filename" text NOT NULL,
	"kind" text DEFAULT 'upload' NOT NULL,
	"source_url" text,
	"text_content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "client_entities" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"code" text NOT NULL,
	"master_entity_id" text,
	"name" text NOT NULL,
	"family_name" text DEFAULT 'Unassigned' NOT NULL,
	"definition" text DEFAULT '' NOT NULL,
	"parent_client_entity_id" text,
	"level" text DEFAULT 'generic' NOT NULL,
	"role" text DEFAULT 'primary' NOT NULL,
	"applicability_type" text DEFAULT 'universal' NOT NULL,
	"is_audience_concept" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"source" text DEFAULT 'master' NOT NULL,
	"source_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"original_ref" text DEFAULT '' NOT NULL,
	"merged_into_id" text,
	"criticality" text DEFAULT 'not_assessed' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text
);
--> statement-breakpoint
CREATE TABLE "client_entity_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"client_entity_id" text NOT NULL,
	"version" integer NOT NULL,
	"action" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"changed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"website_url" text DEFAULT '' NOT NULL,
	"industry_id" text,
	"industry_label" text DEFAULT '' NOT NULL,
	"sub_industry" text DEFAULT '' NOT NULL,
	"primary_offerings" text DEFAULT '' NOT NULL,
	"business_objective" text DEFAULT '' NOT NULL,
	"target_audience" text DEFAULT 'Not yet defined' NOT NULL,
	"business_description" text DEFAULT '' NOT NULL,
	"geographic_market" text DEFAULT '' NOT NULL,
	"primary_language" text DEFAULT 'English' NOT NULL,
	"country" text DEFAULT '' NOT NULL,
	"target_page_types" text DEFAULT '' NOT NULL,
	"business_priorities" text DEFAULT '' NOT NULL,
	"excluded_offerings" text DEFAULT '' NOT NULL,
	"content_restrictions" text DEFAULT '' NOT NULL,
	"competitor_info" text DEFAULT '' NOT NULL,
	"additional_instructions" text DEFAULT '' NOT NULL,
	"base_library_version_id" text,
	"entity_set_status" text DEFAULT 'not_started' NOT NULL,
	"entity_set_approved_at" timestamp with time zone,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "context_instance_sources" (
	"context_instance_id" text NOT NULL,
	"source_id" text NOT NULL,
	"excerpt" text DEFAULT '' NOT NULL,
	CONSTRAINT "context_instance_sources_context_instance_id_source_id_pk" PRIMARY KEY("context_instance_id","source_id")
);
--> statement-breakpoint
CREATE TABLE "context_instances" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"code" text NOT NULL,
	"client_entity_id" text,
	"context_type" text DEFAULT 'geography' NOT NULL,
	"name" text NOT NULL,
	"attributes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"relationship" text DEFAULT '' NOT NULL,
	"applicability" text DEFAULT 'requires_review' NOT NULL,
	"verification_status" text DEFAULT 'requires_verification' NOT NULL,
	"review_status" text DEFAULT 'pending' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "context_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"url" text DEFAULT '' NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"extracted_text" text DEFAULT '' NOT NULL,
	"verified_at" timestamp with time zone,
	"verification_status" text DEFAULT 'unverified' NOT NULL,
	"source_kind" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "decision_framework_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"framework_id" text NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"based_on_version_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text
);
--> statement-breakpoint
CREATE TABLE "decision_frameworks" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "decision_variables" (
	"id" text PRIMARY KEY NOT NULL,
	"framework_version_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"definition" text DEFAULT '' NOT NULL,
	"weight" numeric(6, 2) NOT NULL,
	"inclusion_criteria" text DEFAULT '' NOT NULL,
	"exclusion_criteria" text DEFAULT '' NOT NULL,
	"examples" text DEFAULT '' NOT NULL,
	"weight_reason" text DEFAULT '' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "disambiguation_terms" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"term" text NOT NULL,
	"treatment" text DEFAULT 'exclude' NOT NULL,
	"mapped_client_entity_id" text,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entities" (
	"id" text PRIMARY KEY NOT NULL,
	"library_version_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"family_id" text,
	"definition" text DEFAULT '' NOT NULL,
	"parent_entity_id" text,
	"level" text DEFAULT 'generic' NOT NULL,
	"role" text DEFAULT 'primary' NOT NULL,
	"applicability_type" text DEFAULT 'universal' NOT NULL,
	"is_audience_concept" boolean DEFAULT false NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"original_ref" text DEFAULT '' NOT NULL,
	"source_row" integer,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_aliases" (
	"id" text PRIMARY KEY NOT NULL,
	"entity_id" text,
	"client_entity_id" text,
	"alias" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_attributes" (
	"id" text PRIMARY KEY NOT NULL,
	"entity_id" text,
	"client_entity_id" text,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"status" text DEFAULT 'approved' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_context_applicability" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"client_entity_id" text NOT NULL,
	"applicability" text DEFAULT 'requires_review' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"user_reviewed" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_exclusions" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"client_entity_id" text NOT NULL,
	"master_entity_id" text,
	"reason" text DEFAULT '' NOT NULL,
	"excluded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"restored_at" timestamp with time zone,
	"restored_by" text
);
--> statement-breakpoint
CREATE TABLE "entity_families" (
	"id" text PRIMARY KEY NOT NULL,
	"library_version_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_libraries" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"industry_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_library_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"library_id" text NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"import_summary" jsonb,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "entity_priority_bands" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"label" text NOT NULL,
	"min_pct" numeric(6, 2) NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_relationships" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"code" text NOT NULL,
	"primary_entity_id" text NOT NULL,
	"attribute" text DEFAULT '' NOT NULL,
	"relationship_type" text DEFAULT 'associated_with' NOT NULL,
	"custom_type" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"context_label" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'ai_suggestion' NOT NULL,
	"signature" text NOT NULL,
	"review_status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_suggestions" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"kind" text NOT NULL,
	"affected_entity_ids" jsonb NOT NULL,
	"proposed" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reasoning" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'ai' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"resolved_by" text,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_variable_mappings" (
	"id" text PRIMARY KEY NOT NULL,
	"framework_version_id" text NOT NULL,
	"client_entity_id" text NOT NULL,
	"variable_id" text NOT NULL,
	"value" text DEFAULT 'unreviewed' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"user_reviewed" boolean DEFAULT false NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_weight_results" (
	"id" text PRIMARY KEY NOT NULL,
	"framework_version_id" text NOT NULL,
	"client_entity_id" text NOT NULL,
	"variable_count" integer NOT NULL,
	"reviewed_count" integer NOT NULL,
	"total_variables" integer NOT NULL,
	"variable_coverage" numeric(6, 2) NOT NULL,
	"weighted_coverage" numeric(6, 2) NOT NULL,
	"is_complete" boolean NOT NULL,
	"status" text DEFAULT 'preliminary' NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "export_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" text,
	"kind" text NOT NULL,
	"filename" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_history" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"client_id" text,
	"project_id" text,
	"kind" text NOT NULL,
	"filename" text DEFAULT '' NOT NULL,
	"sheet" text DEFAULT '' NOT NULL,
	"column_mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"accepted_rows" integer DEFAULT 0 NOT NULL,
	"rejected_rows" integer DEFAULT 0 NOT NULL,
	"rejected" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "industries" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"journey_stages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content_genres" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"restrictions" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "new_attribute_candidates" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"project_id" text,
	"client_entity_id" text,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"source_prompt_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "new_entity_candidate_prompts" (
	"candidate_id" text NOT NULL,
	"prompt_id" text NOT NULL,
	CONSTRAINT "new_entity_candidate_prompts_candidate_id_prompt_id_pk" PRIMARY KEY("candidate_id","prompt_id")
);
--> statement-breakpoint
CREATE TABLE "new_entity_candidates" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"project_id" text,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"definition" text DEFAULT '' NOT NULL,
	"family_name" text DEFAULT '' NOT NULL,
	"suggested_attributes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"related_entity_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reason_distinct" text DEFAULT '' NOT NULL,
	"duplicate_warning" text DEFAULT '' NOT NULL,
	"previously_excluded_entity_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"resolved_entity_id" text,
	"resolution_note" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'prompt_discovery' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"name" text NOT NULL,
	"project_type" text DEFAULT 'geography' NOT NULL,
	"is_geographic" boolean DEFAULT true NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"country" text DEFAULT '' NOT NULL,
	"state" text DEFAULT '' NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"locality" text DEFAULT '' NOT NULL,
	"product_category" text DEFAULT '' NOT NULL,
	"service_category" text DEFAULT '' NOT NULL,
	"audience_type" text DEFAULT '' NOT NULL,
	"use_case" text DEFAULT '' NOT NULL,
	"target_url" text DEFAULT '' NOT NULL,
	"business_priorities" text DEFAULT '' NOT NULL,
	"existing_research" text DEFAULT '' NOT NULL,
	"context_approved_at" timestamp with time zone,
	"relationships_approved_at" timestamp with time zone,
	"stage_flags" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prompt_attribute_mappings" (
	"id" text PRIMARY KEY NOT NULL,
	"prompt_id" text NOT NULL,
	"client_entity_id" text,
	"attribute_name" text NOT NULL,
	"is_new" boolean DEFAULT false NOT NULL,
	"reasoning" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'ai' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prompt_context_terms" (
	"id" text PRIMARY KEY NOT NULL,
	"prompt_id" text NOT NULL,
	"term" text NOT NULL,
	"kind" text DEFAULT 'location' NOT NULL,
	"mapped_client_entity_id" text
);
--> statement-breakpoint
CREATE TABLE "prompt_duplicate_candidates" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"prompt_id" text NOT NULL,
	"other_prompt_id" text NOT NULL,
	"kind" text NOT NULL,
	"similarity" real DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prompt_entity_mappings" (
	"id" text PRIMARY KEY NOT NULL,
	"prompt_id" text NOT NULL,
	"client_entity_id" text NOT NULL,
	"reasoning" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'ai' NOT NULL,
	"review_status" text DEFAULT 'pending' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prompts" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"import_id" text,
	"code" text NOT NULL,
	"row_number" integer,
	"keyword" text DEFAULT '' NOT NULL,
	"prompt_text" text NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"prompt_type" text DEFAULT 'unknown' NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"target_url" text DEFAULT '' NOT NULL,
	"persona" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"normalized" text DEFAULT '' NOT NULL,
	"duplicate_of_id" text,
	"duplicate_status" text DEFAULT 'none' NOT NULL,
	"mapping_status" text DEFAULT 'unmapped' NOT NULL,
	"mapping_reasoning" text DEFAULT '' NOT NULL,
	"mapping_source" text DEFAULT '' NOT NULL,
	"review_status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "relationship_contexts" (
	"relationship_id" text NOT NULL,
	"context_instance_id" text NOT NULL,
	CONSTRAINT "relationship_contexts_relationship_id_context_instance_id_pk" PRIMARY KEY("relationship_id","context_instance_id")
);
--> statement-breakpoint
CREATE TABLE "relationship_entities" (
	"relationship_id" text NOT NULL,
	"client_entity_id" text NOT NULL,
	"role" text DEFAULT 'supporting' NOT NULL,
	CONSTRAINT "relationship_entities_relationship_id_client_entity_id_pk" PRIMARY KEY("relationship_id","client_entity_id")
);
--> statement-breakpoint
CREATE TABLE "relationship_prompts" (
	"relationship_id" text NOT NULL,
	"prompt_id" text NOT NULL,
	CONSTRAINT "relationship_prompts_relationship_id_prompt_id_pk" PRIMARY KEY("relationship_id","prompt_id")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "target_pages" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"url" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"page_type" text DEFAULT 'city_page' NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "topic_cluster_members" (
	"cluster_id" text NOT NULL,
	"topic_id" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	CONSTRAINT "topic_cluster_members_cluster_id_topic_id_pk" PRIMARY KEY("cluster_id","topic_id")
);
--> statement-breakpoint
CREATE TABLE "topic_clusters" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"code" text NOT NULL,
	"kind" text NOT NULL,
	"similarity" real DEFAULT 0 NOT NULL,
	"method" text DEFAULT 'lexical' NOT NULL,
	"reasoning" text DEFAULT '' NOT NULL,
	"proposed_topic" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"resolution" text DEFAULT '' NOT NULL,
	"result_topic_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text
);
--> statement-breakpoint
CREATE TABLE "topic_contexts" (
	"topic_id" text NOT NULL,
	"context_instance_id" text NOT NULL,
	CONSTRAINT "topic_contexts_topic_id_context_instance_id_pk" PRIMARY KEY("topic_id","context_instance_id")
);
--> statement-breakpoint
CREATE TABLE "topic_entities" (
	"topic_id" text NOT NULL,
	"client_entity_id" text NOT NULL,
	"role" text DEFAULT 'supporting' NOT NULL,
	CONSTRAINT "topic_entities_topic_id_client_entity_id_pk" PRIMARY KEY("topic_id","client_entity_id")
);
--> statement-breakpoint
CREATE TABLE "topic_generation_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"job_id" text,
	"framework_version_id" text,
	"scope" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "topic_prompts" (
	"topic_id" text NOT NULL,
	"prompt_id" text NOT NULL,
	"placement" text DEFAULT 'requires_review' NOT NULL,
	"suggested_destination" text DEFAULT '' NOT NULL,
	CONSTRAINT "topic_prompts_topic_id_prompt_id_pk" PRIMARY KEY("topic_id","prompt_id")
);
--> statement-breakpoint
CREATE TABLE "topic_review_history" (
	"id" text PRIMARY KEY NOT NULL,
	"topic_id" text NOT NULL,
	"action" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"changed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "topic_target_pages" (
	"id" text PRIMARY KEY NOT NULL,
	"topic_id" text NOT NULL,
	"url" text NOT NULL,
	"context" text DEFAULT '' NOT NULL,
	"anchor_concept" text DEFAULT '' NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "topics" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"code" text NOT NULL,
	"run_id" text,
	"relationship_id" text,
	"topic_type" text DEFAULT 'generic' NOT NULL,
	"primary_entity_id" text NOT NULL,
	"attribute" text DEFAULT '' NOT NULL,
	"broad_topic" text NOT NULL,
	"medium_topic" text NOT NULL,
	"narrow_topic" text NOT NULL,
	"topic_depth" text DEFAULT 'focused' NOT NULL,
	"search_intent" text DEFAULT 'requires_review' NOT NULL,
	"buyer_stage" text DEFAULT '' NOT NULL,
	"content_genre" text DEFAULT '' NOT NULL,
	"content_role" text DEFAULT 'requires_manual_validation' NOT NULL,
	"target_url" text DEFAULT '' NOT NULL,
	"anchor_concept" text DEFAULT '' NOT NULL,
	"context_label" text DEFAULT '' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"relationship_source" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'ai' NOT NULL,
	"consolidation_status" text DEFAULT 'unique_candidate' NOT NULL,
	"review_status" text DEFAULT 'candidate' NOT NULL,
	"parent_topic_id" text,
	"section_of_topic_id" text,
	"merged_into_id" text,
	"lineage" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"signature" text NOT NULL,
	"is_outdated" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"password_hash" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'editor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_members_workspace_id_user_id_pk" PRIMARY KEY("workspace_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_job_batches" ADD CONSTRAINT "ai_job_batches_job_id_ai_generation_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."ai_generation_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_settings" ADD CONSTRAINT "application_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_profiles" ADD CONSTRAINT "business_profiles_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_access" ADD CONSTRAINT "client_access_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_access" ADD CONSTRAINT "client_access_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_entities" ADD CONSTRAINT "client_entities_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_entities" ADD CONSTRAINT "client_entities_master_entity_id_entities_id_fk" FOREIGN KEY ("master_entity_id") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_entity_versions" ADD CONSTRAINT "client_entity_versions_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_industry_id_industries_id_fk" FOREIGN KEY ("industry_id") REFERENCES "public"."industries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_base_library_version_id_entity_library_versions_id_fk" FOREIGN KEY ("base_library_version_id") REFERENCES "public"."entity_library_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_instance_sources" ADD CONSTRAINT "context_instance_sources_context_instance_id_context_instances_id_fk" FOREIGN KEY ("context_instance_id") REFERENCES "public"."context_instances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_instance_sources" ADD CONSTRAINT "context_instance_sources_source_id_context_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."context_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_instances" ADD CONSTRAINT "context_instances_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_instances" ADD CONSTRAINT "context_instances_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_sources" ADD CONSTRAINT "context_sources_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_framework_versions" ADD CONSTRAINT "decision_framework_versions_framework_id_decision_frameworks_id_fk" FOREIGN KEY ("framework_id") REFERENCES "public"."decision_frameworks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_frameworks" ADD CONSTRAINT "decision_frameworks_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_variables" ADD CONSTRAINT "decision_variables_framework_version_id_decision_framework_versions_id_fk" FOREIGN KEY ("framework_version_id") REFERENCES "public"."decision_framework_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disambiguation_terms" ADD CONSTRAINT "disambiguation_terms_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disambiguation_terms" ADD CONSTRAINT "disambiguation_terms_mapped_client_entity_id_client_entities_id_fk" FOREIGN KEY ("mapped_client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_library_version_id_entity_library_versions_id_fk" FOREIGN KEY ("library_version_id") REFERENCES "public"."entity_library_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_family_id_entity_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."entity_families"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_aliases" ADD CONSTRAINT "entity_aliases_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_aliases" ADD CONSTRAINT "entity_aliases_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_attributes" ADD CONSTRAINT "entity_attributes_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_attributes" ADD CONSTRAINT "entity_attributes_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_context_applicability" ADD CONSTRAINT "entity_context_applicability_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_context_applicability" ADD CONSTRAINT "entity_context_applicability_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_exclusions" ADD CONSTRAINT "entity_exclusions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_exclusions" ADD CONSTRAINT "entity_exclusions_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_families" ADD CONSTRAINT "entity_families_library_version_id_entity_library_versions_id_fk" FOREIGN KEY ("library_version_id") REFERENCES "public"."entity_library_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_libraries" ADD CONSTRAINT "entity_libraries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_libraries" ADD CONSTRAINT "entity_libraries_industry_id_industries_id_fk" FOREIGN KEY ("industry_id") REFERENCES "public"."industries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_library_versions" ADD CONSTRAINT "entity_library_versions_library_id_entity_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."entity_libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_priority_bands" ADD CONSTRAINT "entity_priority_bands_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_relationships" ADD CONSTRAINT "entity_relationships_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_relationships" ADD CONSTRAINT "entity_relationships_primary_entity_id_client_entities_id_fk" FOREIGN KEY ("primary_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_suggestions" ADD CONSTRAINT "entity_suggestions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_variable_mappings" ADD CONSTRAINT "entity_variable_mappings_framework_version_id_decision_framework_versions_id_fk" FOREIGN KEY ("framework_version_id") REFERENCES "public"."decision_framework_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_variable_mappings" ADD CONSTRAINT "entity_variable_mappings_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_variable_mappings" ADD CONSTRAINT "entity_variable_mappings_variable_id_decision_variables_id_fk" FOREIGN KEY ("variable_id") REFERENCES "public"."decision_variables"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_weight_results" ADD CONSTRAINT "entity_weight_results_framework_version_id_decision_framework_versions_id_fk" FOREIGN KEY ("framework_version_id") REFERENCES "public"."decision_framework_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_weight_results" ADD CONSTRAINT "entity_weight_results_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "industries" ADD CONSTRAINT "industries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "new_attribute_candidates" ADD CONSTRAINT "new_attribute_candidates_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "new_attribute_candidates" ADD CONSTRAINT "new_attribute_candidates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "new_attribute_candidates" ADD CONSTRAINT "new_attribute_candidates_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "new_entity_candidate_prompts" ADD CONSTRAINT "new_entity_candidate_prompts_candidate_id_new_entity_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."new_entity_candidates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "new_entity_candidate_prompts" ADD CONSTRAINT "new_entity_candidate_prompts_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "new_entity_candidates" ADD CONSTRAINT "new_entity_candidates_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "new_entity_candidates" ADD CONSTRAINT "new_entity_candidates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_attribute_mappings" ADD CONSTRAINT "prompt_attribute_mappings_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_attribute_mappings" ADD CONSTRAINT "prompt_attribute_mappings_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_context_terms" ADD CONSTRAINT "prompt_context_terms_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_duplicate_candidates" ADD CONSTRAINT "prompt_duplicate_candidates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_duplicate_candidates" ADD CONSTRAINT "prompt_duplicate_candidates_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_duplicate_candidates" ADD CONSTRAINT "prompt_duplicate_candidates_other_prompt_id_prompts_id_fk" FOREIGN KEY ("other_prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_entity_mappings" ADD CONSTRAINT "prompt_entity_mappings_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_entity_mappings" ADD CONSTRAINT "prompt_entity_mappings_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompts" ADD CONSTRAINT "prompts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompts" ADD CONSTRAINT "prompts_import_id_import_history_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."import_history"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationship_contexts" ADD CONSTRAINT "relationship_contexts_relationship_id_entity_relationships_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."entity_relationships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationship_contexts" ADD CONSTRAINT "relationship_contexts_context_instance_id_context_instances_id_fk" FOREIGN KEY ("context_instance_id") REFERENCES "public"."context_instances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationship_entities" ADD CONSTRAINT "relationship_entities_relationship_id_entity_relationships_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."entity_relationships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationship_entities" ADD CONSTRAINT "relationship_entities_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationship_prompts" ADD CONSTRAINT "relationship_prompts_relationship_id_entity_relationships_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."entity_relationships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationship_prompts" ADD CONSTRAINT "relationship_prompts_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_pages" ADD CONSTRAINT "target_pages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_cluster_members" ADD CONSTRAINT "topic_cluster_members_cluster_id_topic_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."topic_clusters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_cluster_members" ADD CONSTRAINT "topic_cluster_members_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_clusters" ADD CONSTRAINT "topic_clusters_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_contexts" ADD CONSTRAINT "topic_contexts_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_contexts" ADD CONSTRAINT "topic_contexts_context_instance_id_context_instances_id_fk" FOREIGN KEY ("context_instance_id") REFERENCES "public"."context_instances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_entities" ADD CONSTRAINT "topic_entities_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_entities" ADD CONSTRAINT "topic_entities_client_entity_id_client_entities_id_fk" FOREIGN KEY ("client_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_generation_runs" ADD CONSTRAINT "topic_generation_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_prompts" ADD CONSTRAINT "topic_prompts_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_prompts" ADD CONSTRAINT "topic_prompts_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_review_history" ADD CONSTRAINT "topic_review_history_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_target_pages" ADD CONSTRAINT "topic_target_pages_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topics" ADD CONSTRAINT "topics_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topics" ADD CONSTRAINT "topics_relationship_id_entity_relationships_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."entity_relationships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topics" ADD CONSTRAINT "topics_primary_entity_id_client_entities_id_fk" FOREIGN KEY ("primary_entity_id") REFERENCES "public"."client_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "jobs_status_idx" ON "ai_generation_jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "jobs_project_idx" ON "ai_generation_jobs" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "batches_job_index_uq" ON "ai_job_batches" USING btree ("job_id","batch_index");--> statement-breakpoint
CREATE INDEX "usage_ws_idx" ON "ai_usage_logs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_ws_idx" ON "audit_logs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "client_entities_code_uq" ON "client_entities" USING btree ("client_id","code");--> statement-breakpoint
CREATE INDEX "client_entities_client_status_idx" ON "client_entities" USING btree ("client_id","status");--> statement-breakpoint
CREATE INDEX "cev_entity_idx" ON "client_entity_versions" USING btree ("client_entity_id");--> statement-breakpoint
CREATE INDEX "clients_ws_idx" ON "clients" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ctx_inst_code_uq" ON "context_instances" USING btree ("project_id","code");--> statement-breakpoint
CREATE INDEX "ctx_sources_project_idx" ON "context_sources" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dfv_framework_version_uq" ON "decision_framework_versions" USING btree ("framework_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "dv_version_code_uq" ON "decision_variables" USING btree ("framework_version_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "disambig_client_term_uq" ON "disambiguation_terms" USING btree ("client_id","term");--> statement-breakpoint
CREATE UNIQUE INDEX "entities_version_code_uq" ON "entities" USING btree ("library_version_id","code");--> statement-breakpoint
CREATE INDEX "entities_version_idx" ON "entities" USING btree ("library_version_id");--> statement-breakpoint
CREATE INDEX "alias_entity_idx" ON "entity_aliases" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "alias_client_entity_idx" ON "entity_aliases" USING btree ("client_entity_id");--> statement-breakpoint
CREATE INDEX "attr_entity_idx" ON "entity_attributes" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "attr_client_entity_idx" ON "entity_attributes" USING btree ("client_entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "eca_uq" ON "entity_context_applicability" USING btree ("project_id","client_entity_id");--> statement-breakpoint
CREATE INDEX "exclusions_client_idx" ON "entity_exclusions" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "families_version_name_uq" ON "entity_families" USING btree ("library_version_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "elv_lib_version_uq" ON "entity_library_versions" USING btree ("library_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "rel_code_uq" ON "entity_relationships" USING btree ("project_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "rel_signature_uq" ON "entity_relationships" USING btree ("project_id","signature");--> statement-breakpoint
CREATE INDEX "suggestions_client_idx" ON "entity_suggestions" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "evm_uq" ON "entity_variable_mappings" USING btree ("framework_version_id","client_entity_id","variable_id");--> statement-breakpoint
CREATE INDEX "evm_entity_idx" ON "entity_variable_mappings" USING btree ("client_entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ewr_uq" ON "entity_weight_results" USING btree ("framework_version_id","client_entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "industries_ws_name_uq" ON "industries" USING btree ("workspace_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "nac_uq" ON "new_attribute_candidates" USING btree ("client_id","client_entity_id","normalized_name");--> statement-breakpoint
CREATE UNIQUE INDEX "nec_client_name_uq" ON "new_entity_candidates" USING btree ("client_id","normalized_name");--> statement-breakpoint
CREATE INDEX "projects_client_idx" ON "projects" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "pam_prompt_idx" ON "prompt_attribute_mappings" USING btree ("prompt_id");--> statement-breakpoint
CREATE INDEX "pct_prompt_idx" ON "prompt_context_terms" USING btree ("prompt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pdc_uq" ON "prompt_duplicate_candidates" USING btree ("prompt_id","other_prompt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pem_uq" ON "prompt_entity_mappings" USING btree ("prompt_id","client_entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "prompts_project_code_uq" ON "prompts" USING btree ("project_id","code");--> statement-breakpoint
CREATE INDEX "prompts_project_idx" ON "prompts" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "prompts_norm_idx" ON "prompts" USING btree ("project_id","normalized");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "target_pages_project_url_uq" ON "target_pages" USING btree ("project_id","url");--> statement-breakpoint
CREATE UNIQUE INDEX "tc_code_uq" ON "topic_clusters" USING btree ("project_id","code");--> statement-breakpoint
CREATE INDEX "trh_topic_idx" ON "topic_review_history" USING btree ("topic_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ttp_uq" ON "topic_target_pages" USING btree ("topic_id","url");--> statement-breakpoint
CREATE UNIQUE INDEX "topics_code_uq" ON "topics" USING btree ("project_id","code");--> statement-breakpoint
CREATE INDEX "topics_project_idx" ON "topics" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "topics_signature_idx" ON "topics" USING btree ("project_id","signature");