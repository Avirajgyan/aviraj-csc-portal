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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      csc_control: {
        Row: {
          cam1_device: string | null
          cam1_on: boolean
          cam2_device: string | null
          cam2_on: boolean
          id: number
          mic_laptop_on: boolean
          mic_usb_on: boolean
          restart_requested_at: string | null
          speaker_on: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cam1_device?: string | null
          cam1_on?: boolean
          cam2_device?: string | null
          cam2_on?: boolean
          id?: number
          mic_laptop_on?: boolean
          mic_usb_on?: boolean
          restart_requested_at?: string | null
          speaker_on?: boolean
          updated_at?: string
        }
        Update: {
          cam1_device?: string | null
          cam1_on?: boolean
          cam2_device?: string | null
          cam2_on?: boolean
          id?: number
          mic_laptop_on?: boolean
          mic_usb_on?: boolean
          restart_requested_at?: string | null
          speaker_on?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      customer_tokens: {
        Row: {
          account_no: string | null
          called_at: string | null
          created_at: string
          customer_name: string
          description: string | null
          documents: string[]
          done_at: string | null
          id: string
          mobile: string
          referral_mobile: string | null
          referral_name: string | null
          serving_at: string | null
          status: string
          token_code: string | null
          token_no: number
          work_type: string
        }
        ComputedFields: never
        Insert: {
          account_no?: string | null
          called_at?: string | null
          created_at?: string
          customer_name: string
          description?: string | null
          documents?: string[]
          done_at?: string | null
          id?: string
          mobile: string
          referral_mobile?: string | null
          referral_name?: string | null
          serving_at?: string | null
          status?: string
          token_code?: never
          token_no?: number
          work_type: string
        }
        Update: {
          account_no?: string | null
          called_at?: string | null
          created_at?: string
          customer_name?: string
          description?: string | null
          documents?: string[]
          done_at?: string | null
          id?: string
          mobile?: string
          referral_mobile?: string | null
          referral_name?: string | null
          serving_at?: string | null
          status?: string
          token_code?: never
          token_no?: number
          work_type?: string
        }
        Relationships: []
      }
      leads: {
        Row: {
          account_no: string | null
          created_at: string
          id: string
          last_token_code: string | null
          last_work_type: string | null
          mobile: string
          name: string
          referred_by: string | null
          source: string
          status: string
          token_count: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_no?: string | null
          created_at?: string
          id?: string
          last_token_code?: string | null
          last_work_type?: string | null
          mobile: string
          name: string
          referred_by?: string | null
          source?: string
          status?: string
          token_count?: number
          updated_at?: string
        }
        Update: {
          account_no?: string | null
          created_at?: string
          id?: string
          last_token_code?: string | null
          last_work_type?: string | null
          mobile?: string
          name?: string
          referred_by?: string | null
          source?: string
          status?: string
          token_count?: number
          updated_at?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      admin_exists: { Args: Record<PropertyKey, never>; Returns: boolean }
      am_i_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      create_token: {
        Args: {
          p_account: string
          p_desc: string
          p_docs: string[]
          p_mobile: string
          p_name: string
          p_ref_mobile: string
          p_ref_name: string
          p_work: string
        }
        Returns: Json
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      normalize_in_mobile: { Args: { p: string }; Returns: string }
    }
    Enums: {
      app_role: "admin"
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
  public: {
    Enums: {
      app_role: ["admin"],
    },
  },
} as const
