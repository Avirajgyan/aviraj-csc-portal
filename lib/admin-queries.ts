import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { TOKEN_REFRESH_MS } from "./csc";
import type { Tables } from "@/integrations/supabase/types";

export type TokenRow = Tables<"customer_tokens">;
export type LeadRow = Tables<"leads">;
export type ControlRow = Tables<"csc_control">;

export const isAdminQuery = queryOptions({
  queryKey: ["am_i_admin"],
  queryFn: async () => {
    const { data, error } = await supabase.rpc("am_i_admin");
    if (error) throw error;
    return data === true;
  },
});

export const tokensQuery = queryOptions({
  queryKey: ["tokens"],
  queryFn: async () => {
    const { data, error } = await supabase
      .from("customer_tokens")
      .select("*")
      .order("token_no", { ascending: false })
      .limit(500);
    if (error) throw error;
    return data;
  },
  refetchInterval: TOKEN_REFRESH_MS,
  refetchIntervalInBackground: true,
});

export const leadsQuery = queryOptions({
  queryKey: ["leads"],
  queryFn: async () => {
    const { data, error } = await supabase
      .from("leads")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(1000);
    if (error) throw error;
    return data;
  },
  refetchInterval: TOKEN_REFRESH_MS,
  refetchIntervalInBackground: true,
});

export const controlQuery = queryOptions({
  queryKey: ["csc_control"],
  queryFn: async () => {
    const { data, error } = await supabase.from("csc_control").select("*").eq("id", 1).single();
    if (error) throw error;
    return data;
  },
});
