export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      abuse_limits: {
        Row: {
          action: string
          count: number
          hashed_key: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          action: string
          count: number
          hashed_key: string
          window_start: string
        }
        Update: {
          action?: string
          count?: number
          hashed_key?: string
          window_start?: string
        }
        Relationships: []
      }
      admin_activity: {
        Row: {
          action: string
          actor_id: string
          created_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          metadata: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          metadata?: NonNullable<Json>
        }
        Update: {
          action?: string
          actor_id?: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          metadata?: NonNullable<Json>
        }
        Relationships: []
      }
      admin_sessions: {
        Row: {
          expires_at: string
          last_seen_at: string
          revoked_at: string | null
          session_id: string
          started_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          expires_at: string
          last_seen_at?: string
          revoked_at?: string | null
          session_id: string
          started_at?: string
          user_id: string
        }
        Update: {
          expires_at?: string
          last_seen_at?: string
          revoked_at?: string | null
          session_id?: string
          started_at?: string
          user_id?: string
        }
        Relationships: []
      }
      admin_users: {
        Row: {
          created_at: string
          enabled: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enabled?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      authors: {
        Row: {
          biography: string | null
          birth_year: number | null
          created_at: string
          death_year: number | null
          deleted_at: string | null
          id: string
          lifespan_label: string | null
          name: string
          revision: number
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          biography?: string | null
          birth_year?: number | null
          created_at?: string
          death_year?: number | null
          deleted_at?: string | null
          id?: string
          lifespan_label?: string | null
          name: string
          revision?: number
          slug: string
          updated_at?: string
        }
        Update: {
          biography?: string | null
          birth_year?: number | null
          created_at?: string
          death_year?: number | null
          deleted_at?: string | null
          id?: string
          lifespan_label?: string | null
          name?: string
          revision?: number
          slug?: string
          updated_at?: string
        }
        Relationships: []
      }
      book_authors: {
        Row: {
          author_id: string
          book_id: string
          position: number
        }
        ComputedFields: never
        Insert: {
          author_id: string
          book_id: string
          position: number
        }
        Update: {
          author_id?: string
          book_id?: string
          position?: number
        }
        Relationships: [
          {
            foreignKeyName: "book_authors_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "authors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "book_authors_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      books: {
        Row: {
          created_at: string
          date_label: string | null
          deleted_at: string | null
          description: string | null
          id: string
          original_title: string | null
          publication_year: number | null
          revision: number
          slug: string
          title: string
          updated_at: string
          work_type: Database["public"]["Enums"]["work_type"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          date_label?: string | null
          deleted_at?: string | null
          description?: string | null
          id?: string
          original_title?: string | null
          publication_year?: number | null
          revision?: number
          slug: string
          title: string
          updated_at?: string
          work_type?: Database["public"]["Enums"]["work_type"]
        }
        Update: {
          created_at?: string
          date_label?: string | null
          deleted_at?: string | null
          description?: string | null
          id?: string
          original_title?: string | null
          publication_year?: number | null
          revision?: number
          slug?: string
          title?: string
          updated_at?: string
          work_type?: Database["public"]["Enums"]["work_type"]
        }
        Relationships: []
      }
      content_reports: {
        Row: {
          created_at: string
          excerpt_id: string | null
          excerpt_slug_snapshot: string
          explanation: string | null
          id: string
          reason: string
          resolved_at: string | null
          state: Database["public"]["Enums"]["report_state"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          excerpt_id?: string | null
          excerpt_slug_snapshot: string
          explanation?: string | null
          id?: string
          reason: string
          resolved_at?: string | null
          state?: Database["public"]["Enums"]["report_state"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          excerpt_id?: string | null
          excerpt_slug_snapshot?: string
          explanation?: string | null
          id?: string
          reason?: string
          resolved_at?: string | null
          state?: Database["public"]["Enums"]["report_state"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "content_reports_excerpt_id_fkey"
            columns: ["excerpt_id"]
            isOneToOne: false
            referencedRelation: "excerpts"
            referencedColumns: ["id"]
          },
        ]
      }
      content_revisions: {
        Row: {
          action: string | null
          actor_id: string
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          revision: number
          snapshot: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          action?: string | null
          actor_id: string
          created_at?: string
          entity_id: string
          entity_type: string
          id?: string
          revision: number
          snapshot: NonNullable<Json>
        }
        Update: {
          action?: string | null
          actor_id?: string
          created_at?: string
          entity_id?: string
          entity_type?: string
          id?: string
          revision?: number
          snapshot?: NonNullable<Json>
        }
        Relationships: []
      }
      editions: {
        Row: {
          book_id: string | null
          created_at: string
          date_label: string | null
          deleted_at: string | null
          id: string
          publication_year: number | null
          publisher: string | null
          revision: number
          source_url: string | null
          title: string | null
          translator: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          book_id?: string | null
          created_at?: string
          date_label?: string | null
          deleted_at?: string | null
          id?: string
          publication_year?: number | null
          publisher?: string | null
          revision?: number
          source_url?: string | null
          title?: string | null
          translator?: string | null
          updated_at?: string
        }
        Update: {
          book_id?: string | null
          created_at?: string
          date_label?: string | null
          deleted_at?: string | null
          id?: string
          publication_year?: number | null
          publisher?: string | null
          revision?: number
          source_url?: string | null
          title?: string | null
          translator?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "editions_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      excerpt_search: {
        Row: {
          document: unknown
          excerpt_id: string
          names: string
        }
        ComputedFields: never
        Insert: {
          document: unknown
          excerpt_id: string
          names: string
        }
        Update: {
          document?: unknown
          excerpt_id?: string
          names?: string
        }
        Relationships: [
          {
            foreignKeyName: "excerpt_search_excerpt_id_fkey"
            columns: ["excerpt_id"]
            isOneToOne: true
            referencedRelation: "excerpts"
            referencedColumns: ["id"]
          },
        ]
      }
      excerpt_topics: {
        Row: {
          excerpt_id: string
          topic_id: string
        }
        ComputedFields: never
        Insert: {
          excerpt_id: string
          topic_id: string
        }
        Update: {
          excerpt_id?: string
          topic_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "excerpt_topics_excerpt_id_fkey"
            columns: ["excerpt_id"]
            isOneToOne: false
            referencedRelation: "excerpts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "excerpt_topics_topic_id_fkey"
            columns: ["topic_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id"]
          },
        ]
      }
      excerpt_working_drafts: {
        Row: {
          base_revision: number
          draft_revision: number
          excerpt_id: string
          last_mutation_id: string | null
          snapshot: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          base_revision: number
          draft_revision?: number
          excerpt_id: string
          last_mutation_id?: string | null
          snapshot: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          base_revision?: number
          draft_revision?: number
          excerpt_id?: string
          last_mutation_id?: string | null
          snapshot?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "excerpt_working_drafts_excerpt_id_fkey"
            columns: ["excerpt_id"]
            isOneToOne: true
            referencedRelation: "excerpts"
            referencedColumns: ["id"]
          },
        ]
      }
      excerpts: {
        Row: {
          author_id: string | null
          body: string
          body_hash: string | null
          book_id: string | null
          chapter: string | null
          classification:
            | Database["public"]["Enums"]["excerpt_classification"]
            | null
          context: string | null
          created_at: string
          deleted_at: string | null
          edition_id: string | null
          first_published_at: string | null
          id: string
          page_reference: string | null
          publish_at: string | null
          revision: number
          seo_description: string | null
          seo_title: string | null
          slug: string
          source_date_label: string | null
          source_title: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["publication_status"]
          title: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          body: string
          body_hash?: never
          book_id?: string | null
          chapter?: string | null
          classification?:
            | Database["public"]["Enums"]["excerpt_classification"]
            | null
          context?: string | null
          created_at?: string
          deleted_at?: string | null
          edition_id?: string | null
          first_published_at?: string | null
          id?: string
          page_reference?: string | null
          publish_at?: string | null
          revision?: number
          seo_description?: string | null
          seo_title?: string | null
          slug: string
          source_date_label?: string | null
          source_title?: string | null
          source_url?: string | null
          status?: Database["public"]["Enums"]["publication_status"]
          title?: string | null
          updated_at?: string
        }
        Update: {
          author_id?: string | null
          body?: string
          body_hash?: never
          book_id?: string | null
          chapter?: string | null
          classification?:
            | Database["public"]["Enums"]["excerpt_classification"]
            | null
          context?: string | null
          created_at?: string
          deleted_at?: string | null
          edition_id?: string | null
          first_published_at?: string | null
          id?: string
          page_reference?: string | null
          publish_at?: string | null
          revision?: number
          seo_description?: string | null
          seo_title?: string | null
          slug?: string
          source_date_label?: string | null
          source_title?: string | null
          source_url?: string | null
          status?: Database["public"]["Enums"]["publication_status"]
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "excerpts_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "authors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "excerpts_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "excerpts_edition_work_fk"
            columns: ["edition_id", "book_id"]
            isOneToOne: false
            referencedRelation: "editions"
            referencedColumns: ["id", "book_id"]
          },
        ]
      }
      homepage_sections: {
        Row: {
          created_at: string
          enabled: boolean
          heading: string
          id: string
          item_count: number
          layout_variant: Database["public"]["Enums"]["layout_variant"]
          mode: Database["public"]["Enums"]["homepage_mode"]
          position: number
          revision: number
          rotation: Database["public"]["Enums"]["rotation_interval"]
          section_key: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enabled?: boolean
          heading: string
          id?: string
          item_count: number
          layout_variant?: Database["public"]["Enums"]["layout_variant"]
          mode?: Database["public"]["Enums"]["homepage_mode"]
          position: number
          revision?: number
          rotation?: Database["public"]["Enums"]["rotation_interval"]
          section_key: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          heading?: string
          id?: string
          item_count?: number
          layout_variant?: Database["public"]["Enums"]["layout_variant"]
          mode?: Database["public"]["Enums"]["homepage_mode"]
          position?: number
          revision?: number
          rotation?: Database["public"]["Enums"]["rotation_interval"]
          section_key?: string
          updated_at?: string
        }
        Relationships: []
      }
      homepage_selections: {
        Row: {
          author_id: string | null
          book_id: string | null
          excerpt_id: string | null
          position: number
          section_id: string
          topic_id: string | null
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          book_id?: string | null
          excerpt_id?: string | null
          position: number
          section_id: string
          topic_id?: string | null
        }
        Update: {
          author_id?: string | null
          book_id?: string | null
          excerpt_id?: string | null
          position?: number
          section_id?: string
          topic_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "homepage_selections_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "authors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "homepage_selections_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "homepage_selections_excerpt_id_fkey"
            columns: ["excerpt_id"]
            isOneToOne: false
            referencedRelation: "excerpts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "homepage_selections_section_id_fkey"
            columns: ["section_id"]
            isOneToOne: false
            referencedRelation: "homepage_sections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "homepage_selections_topic_id_fkey"
            columns: ["topic_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id"]
          },
        ]
      }
      navigation_items: {
        Row: {
          created_at: string
          enabled: boolean
          href: string
          id: string
          label: string
          position: number
          revision: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enabled?: boolean
          href: string
          id?: string
          label: string
          position: number
          revision?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          href?: string
          id?: string
          label?: string
          position?: number
          revision?: number
          updated_at?: string
        }
        Relationships: []
      }
      pages: {
        Row: {
          body: string
          created_at: string
          hidden: boolean
          id: string
          position: number
          published: boolean
          revision: number
          seo_description: string | null
          seo_title: string | null
          slug: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          hidden?: boolean
          id?: string
          position?: number
          published?: boolean
          revision?: number
          seo_description?: string | null
          seo_title?: string | null
          slug: string
          title: string
          updated_at?: string
        }
        Update: {
          body?: string
          created_at?: string
          hidden?: boolean
          id?: string
          position?: number
          published?: boolean
          revision?: number
          seo_description?: string | null
          seo_title?: string | null
          slug?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      recycled_links: {
        Row: {
          created_at: string
          extra_id: string | null
          link_kind: string
          owner_id: string
          owner_type: string
          position: number | null
          related_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          extra_id?: string | null
          link_kind: string
          owner_id: string
          owner_type: string
          position?: number | null
          related_id: string
        }
        Update: {
          created_at?: string
          extra_id?: string | null
          link_kind?: string
          owner_id?: string
          owner_type?: string
          position?: number | null
          related_id?: string
        }
        Relationships: []
      }
      redirects: {
        Row: {
          created_at: string
          id: string
          new_path: string
          old_path: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          new_path: string
          old_path: string
        }
        Update: {
          created_at?: string
          id?: string
          new_path?: string
          old_path?: string
        }
        Relationships: []
      }
      site_settings: {
        Row: {
          appearance: NonNullable<Json>
          brand: string
          contact_email: string | null
          created_at: string
          description: string
          footer_text: string
          id: number
          maintenance_mode: boolean
          reports_enabled: boolean
          revision: number
          seo_description: string | null
          seo_title: string | null
          suggestions_enabled: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          appearance?: NonNullable<Json>
          brand: string
          contact_email?: string | null
          created_at?: string
          description: string
          footer_text?: string
          id?: number
          maintenance_mode?: boolean
          reports_enabled?: boolean
          revision?: number
          seo_description?: string | null
          seo_title?: string | null
          suggestions_enabled?: boolean
          updated_at?: string
        }
        Update: {
          appearance?: NonNullable<Json>
          brand?: string
          contact_email?: string | null
          created_at?: string
          description?: string
          footer_text?: string
          id?: number
          maintenance_mode?: boolean
          reports_enabled?: boolean
          revision?: number
          seo_description?: string | null
          seo_title?: string | null
          suggestions_enabled?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      submissions: {
        Row: {
          author_name: string | null
          body: string
          created_at: string
          id: string
          resolved_at: string | null
          resulting_excerpt_id: string | null
          source_details: string | null
          source_url: string | null
          state: Database["public"]["Enums"]["moderation_state"]
          updated_at: string
          work_title: string | null
        }
        ComputedFields: never
        Insert: {
          author_name?: string | null
          body: string
          created_at?: string
          id?: string
          resolved_at?: string | null
          resulting_excerpt_id?: string | null
          source_details?: string | null
          source_url?: string | null
          state?: Database["public"]["Enums"]["moderation_state"]
          updated_at?: string
          work_title?: string | null
        }
        Update: {
          author_name?: string | null
          body?: string
          created_at?: string
          id?: string
          resolved_at?: string | null
          resulting_excerpt_id?: string | null
          source_details?: string | null
          source_url?: string | null
          state?: Database["public"]["Enums"]["moderation_state"]
          updated_at?: string
          work_title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "submissions_resulting_excerpt_id_fkey"
            columns: ["resulting_excerpt_id"]
            isOneToOne: false
            referencedRelation: "excerpts"
            referencedColumns: ["id"]
          },
        ]
      }
      topics: {
        Row: {
          created_at: string
          deleted_at: string | null
          description: string | null
          id: string
          name: string
          revision: number
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          id?: string
          name: string
          revision?: number
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          id?: string
          name?: string
          revision?: number
          slug?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      admin_bulk_purge: {
        Args: { p_confirmation: string; p_items: Json; p_operation_id: string }
        Returns: Json
      }
      admin_bulk_recycle: {
        Args: { p_items: Json; p_operation_id: string }
        Returns: Json
      }
      admin_bulk_restore: {
        Args: { p_items: Json; p_operation_id: string }
        Returns: Json
      }
      admin_commit_working_draft: {
        Args: {
          p_author_id: string
          p_base_revision: number
          p_body: string
          p_book_id: string
          p_chapter: string
          p_classification: Database["public"]["Enums"]["excerpt_classification"]
          p_context: string
          p_draft_revision: number
          p_edition_id: string
          p_id: string
          p_mutation_id: string
          p_page_reference: string
          p_seo_description: string
          p_seo_title: string
          p_slug: string
          p_source_date_label: string
          p_source_title: string
          p_source_url: string
          p_title: string
          p_topic_ids: string[]
        }
        Returns: {
          author_id: string | null
          body: string
          body_hash: string | null
          book_id: string | null
          chapter: string | null
          classification:
            | Database["public"]["Enums"]["excerpt_classification"]
            | null
          context: string | null
          created_at: string
          deleted_at: string | null
          edition_id: string | null
          first_published_at: string | null
          id: string
          page_reference: string | null
          publish_at: string | null
          revision: number
          seo_description: string | null
          seo_title: string | null
          slug: string
          source_date_label: string | null
          source_title: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["publication_status"]
          title: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "excerpts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_count_excerpt_duplicates: {
        Args: { p_body: string; p_exclude_id?: string }
        Returns: number
      }
      admin_delete_new_draft: {
        Args: { p_draft_revision: number; p_id: string }
        Returns: undefined
      }
      admin_discard_working_draft: {
        Args: { p_draft_revision: number; p_id: string }
        Returns: undefined
      }
      admin_export_content: { Args: Record<PropertyKey, never>; Returns: Json }
      admin_publish_excerpt: {
        Args: {
          p_action: string
          p_base_revision: number
          p_draft_revision: number
          p_expected_state: string
          p_id: string
          p_operation_id: string
          p_publish_at: string
          p_slug: string
        }
        Returns: {
          author_id: string | null
          body: string
          body_hash: string | null
          book_id: string | null
          chapter: string | null
          classification:
            | Database["public"]["Enums"]["excerpt_classification"]
            | null
          context: string | null
          created_at: string
          deleted_at: string | null
          edition_id: string | null
          first_published_at: string | null
          id: string
          page_reference: string | null
          publish_at: string | null
          revision: number
          seo_description: string | null
          seo_title: string | null
          slug: string
          source_date_label: string | null
          source_title: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["publication_status"]
          title: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "excerpts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_purge_recycled: {
        Args: {
          p_confirmation: string
          p_entity_type: string
          p_expected_revision: number
          p_id: string
          p_operation_id: string
        }
        Returns: Json
      }
      admin_recycle_bin: {
        Args: {
          p_limit: number
          p_offset: number
          p_query: string
          p_type: string
        }
        Returns: {
          blockers: number
          deleted_at: string
          detail: string
          entity_type: string
          id: string
          label: string
          revision: number
          total: number
        }[]
      }
      admin_recycle_excerpt: {
        Args: {
          p_expected_revision: number
          p_expected_state: string
          p_id: string
          p_operation_id: string
        }
        Returns: {
          author_id: string | null
          body: string
          body_hash: string | null
          book_id: string | null
          chapter: string | null
          classification:
            | Database["public"]["Enums"]["excerpt_classification"]
            | null
          context: string | null
          created_at: string
          deleted_at: string | null
          edition_id: string | null
          first_published_at: string | null
          id: string
          page_reference: string | null
          publish_at: string | null
          revision: number
          seo_description: string | null
          seo_title: string | null
          slug: string
          source_date_label: string | null
          source_title: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["publication_status"]
          title: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "excerpts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_recycle_excerpt_draft: {
        Args: { p_draft_revision: number; p_id: string; p_revision: number }
        Returns: undefined
      }
      admin_restore_excerpt: {
        Args: {
          p_expected_revision: number
          p_id: string
          p_operation_id: string
        }
        Returns: {
          author_id: string | null
          body: string
          body_hash: string | null
          book_id: string | null
          chapter: string | null
          classification:
            | Database["public"]["Enums"]["excerpt_classification"]
            | null
          context: string | null
          created_at: string
          deleted_at: string | null
          edition_id: string | null
          first_published_at: string | null
          id: string
          page_reference: string | null
          publish_at: string | null
          revision: number
          seo_description: string | null
          seo_title: string | null
          slug: string
          source_date_label: string | null
          source_title: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["publication_status"]
          title: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "excerpts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_restore_excerpt_revision: {
        Args: {
          p_base_revision: number
          p_draft_revision: number
          p_id: string
          p_operation_id: string
          p_revision: number
        }
        Returns: {
          base_revision: number
          draft_revision: number
          excerpt_id: string
          last_mutation_id: string | null
          snapshot: NonNullable<Json>
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "excerpt_working_drafts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_save_author: {
        Args: {
          p_biography: string
          p_birth_year: number
          p_death_year: number
          p_expected_revision: number
          p_id: string
          p_lifespan_label: string
          p_name: string
          p_slug: string
        }
        Returns: {
          biography: string | null
          birth_year: number | null
          created_at: string
          death_year: number | null
          deleted_at: string | null
          id: string
          lifespan_label: string | null
          name: string
          revision: number
          slug: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "authors"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_save_book: {
        Args: {
          p_author_ids: string[]
          p_date_label: string
          p_description: string
          p_expected_revision: number
          p_id: string
          p_original_title: string
          p_publication_year: number
          p_slug: string
          p_title: string
          p_work_type: Database["public"]["Enums"]["work_type"]
        }
        Returns: {
          created_at: string
          date_label: string | null
          deleted_at: string | null
          description: string | null
          id: string
          original_title: string | null
          publication_year: number | null
          revision: number
          slug: string
          title: string
          updated_at: string
          work_type: Database["public"]["Enums"]["work_type"]
        }
        SetofOptions: {
          from: "*"
          to: "books"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_save_edition: {
        Args: {
          p_book_id: string
          p_date_label: string
          p_expected_revision: number
          p_id: string
          p_publication_year: number
          p_publisher: string
          p_source_url: string
          p_title: string
          p_translator: string
        }
        Returns: {
          book_id: string
          created_at: string
          date_label: string | null
          deleted_at: string | null
          id: string
          publication_year: number | null
          publisher: string | null
          revision: number
          source_url: string | null
          title: string | null
          translator: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "editions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_save_excerpt: {
        Args: {
          p_author_id: string
          p_body: string
          p_book_id: string
          p_chapter: string
          p_context: string
          p_edition_id: string
          p_expected_revision: number
          p_id: string
          p_page_reference: string
          p_seo_description: string
          p_seo_title: string
          p_slug: string
          p_source_url: string
          p_title: string
          p_topic_ids: string[]
        }
        Returns: {
          author_id: string | null
          body: string
          body_hash: string | null
          book_id: string | null
          chapter: string | null
          classification:
            | Database["public"]["Enums"]["excerpt_classification"]
            | null
          context: string | null
          created_at: string
          deleted_at: string | null
          edition_id: string | null
          first_published_at: string | null
          id: string
          page_reference: string | null
          publish_at: string | null
          revision: number
          seo_description: string | null
          seo_title: string | null
          slug: string
          source_date_label: string | null
          source_title: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["publication_status"]
          title: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "excerpts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_save_excerpt_v2: {
        Args: {
          p_author_id: string
          p_body: string
          p_book_id: string
          p_chapter: string
          p_classification: Database["public"]["Enums"]["excerpt_classification"]
          p_context: string
          p_edition_id: string
          p_expected_revision: number
          p_id: string
          p_page_reference: string
          p_seo_description: string
          p_seo_title: string
          p_slug: string
          p_source_date_label: string
          p_source_title: string
          p_source_url: string
          p_title: string
          p_topic_ids: string[]
        }
        Returns: {
          author_id: string | null
          body: string
          body_hash: string | null
          book_id: string | null
          chapter: string | null
          classification:
            | Database["public"]["Enums"]["excerpt_classification"]
            | null
          context: string | null
          created_at: string
          deleted_at: string | null
          edition_id: string | null
          first_published_at: string | null
          id: string
          page_reference: string | null
          publish_at: string | null
          revision: number
          seo_description: string | null
          seo_title: string | null
          slug: string
          source_date_label: string | null
          source_title: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["publication_status"]
          title: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "excerpts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_move_info_page: { Args: { p_direction: string; p_slug: string }; Returns: undefined }
      admin_save_homepage: { Args: { p_sections: Json }; Returns: undefined }
      admin_save_topic: {
        Args: {
          p_description: string
          p_expected_revision: number
          p_id: string
          p_name: string
          p_slug: string
        }
        Returns: {
          created_at: string
          deleted_at: string | null
          description: string | null
          id: string
          name: string
          revision: number
          slug: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "topics"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_save_working_draft: {
        Args: {
          p_base_revision: number
          p_draft_revision: number
          p_id: string
          p_mutation_id: string
          p_snapshot: Json
        }
        Returns: {
          base_revision: number
          draft_revision: number
          excerpt_id: string
          last_mutation_id: string | null
          snapshot: NonNullable<Json>
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "excerpt_working_drafts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_set_excerpt_state: {
        Args: {
          p_action: string
          p_base_revision: number
          p_expected_state: string
          p_id: string
          p_operation_id: string
          p_publish_at: string
        }
        Returns: {
          author_id: string | null
          body: string
          body_hash: string | null
          book_id: string | null
          chapter: string | null
          classification:
            | Database["public"]["Enums"]["excerpt_classification"]
            | null
          context: string | null
          created_at: string
          deleted_at: string | null
          edition_id: string | null
          first_published_at: string | null
          id: string
          page_reference: string | null
          publish_at: string | null
          revision: number
          seo_description: string | null
          seo_title: string | null
          slug: string
          source_date_label: string | null
          source_title: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["publication_status"]
          title: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "excerpts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_set_source_recycled: {
        Args: {
          p_entity_type: string
          p_expected_revision: number
          p_id: string
          p_recycled: boolean
        }
        Returns: Json
      }
      establish_admin_session: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      random_excerpt: { Args: { p_exclude?: string }; Returns: string }
      revoke_admin_session: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      search_directory: {
        Args: { p_kind: string; p_page?: number; p_q?: string; p_size?: number }
        Returns: Json
      }
      search_excerpts: {
        Args: {
          p_author?: string
          p_book?: string
          p_classification?: string
          p_from?: number
          p_page?: number
          p_q?: string
          p_size?: number
          p_sort?: string
          p_to?: number
          p_topic?: string
        }
        Returns: Json
      }
      touch_admin_session: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
    }
    Enums: {
      excerpt_classification:
        | "quotation"
        | "passage"
        | "essay"
        | "letter"
        | "speech"
        | "poem"
        | "article"
        | "other"
      homepage_mode: "manual" | "latest" | "automatic"
      layout_variant: "standard" | "stacked"
      moderation_state: "pending" | "accepted" | "rejected"
      publication_status: "draft" | "scheduled" | "published" | "unpublished"
      report_state: "pending" | "resolved" | "dismissed"
      rotation_interval: "daily" | "weekly"
      work_type:
        | "book"
        | "essay"
        | "letter"
        | "speech"
        | "poem"
        | "article"
        | "collection"
        | "other"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      excerpt_classification: [
        "quotation",
        "passage",
        "essay",
        "letter",
        "speech",
        "poem",
        "article",
        "other",
      ],
      homepage_mode: ["manual", "latest", "automatic"],
      layout_variant: ["standard", "stacked"],
      moderation_state: ["pending", "accepted", "rejected"],
      publication_status: ["draft", "scheduled", "published", "unpublished"],
      report_state: ["pending", "resolved", "dismissed"],
      rotation_interval: ["daily", "weekly"],
      work_type: [
        "book",
        "essay",
        "letter",
        "speech",
        "poem",
        "article",
        "collection",
        "other",
      ],
    },
  },
} as const
