
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "app_settings": {
                  Row: {
                    "address": string | null,"allow_negative_available": boolean,"business_name": string,"default_short_action": Database["public"]['Enums']["short_action"],"default_terms": Database["public"]['Enums']["payment_terms"],"id": boolean,"invoice_footer": string | null,"khr_rounding_step": number,"margin_warning_pct": number,"phone": string | null,"price_increase_warning_pct": number,"stock_adjust_roles": (Database["public"]['Enums']["app_role"])[],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"allow_negative_available"?: boolean,"business_name"?: string,"default_short_action"?: Database["public"]['Enums']["short_action"],"default_terms"?: Database["public"]['Enums']["payment_terms"],"id"?: boolean,"invoice_footer"?: string | null,"khr_rounding_step"?: number,"margin_warning_pct"?: number,"phone"?: string | null,"price_increase_warning_pct"?: number,"stock_adjust_roles"?: (Database["public"]['Enums']["app_role"])[],"updated_at"?: string
                  }
                  Update: {
                    "address"?: string | null,"allow_negative_available"?: boolean,"business_name"?: string,"default_short_action"?: Database["public"]['Enums']["short_action"],"default_terms"?: Database["public"]['Enums']["payment_terms"],"id"?: boolean,"invoice_footer"?: string | null,"khr_rounding_step"?: number,"margin_warning_pct"?: number,"phone"?: string | null,"price_increase_warning_pct"?: number,"stock_adjust_roles"?: (Database["public"]['Enums']["app_role"])[],"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"audit_log": {
                  Row: {
                    "action": string,"actor": string | null,"at": string,"id": number,"new_data": Json | null,"old_data": Json | null,"row_id": string | null,"table_name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor"?: string | null,"at"?: string,"id"?: number,"new_data"?: Json | null,"old_data"?: Json | null,"row_id"?: string | null,"table_name": string
                  }
                  Update: {
                    "action"?: string,"actor"?: string | null,"at"?: string,"id"?: number,"new_data"?: Json | null,"old_data"?: Json | null,"row_id"?: string | null,"table_name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"client_mutations": {
                  Row: {
                    "created_at": string,"idempotency_key": string,"result": Json | null,"rpc": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"idempotency_key": string,"result"?: Json | null,"rpc": string,"user_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"idempotency_key"?: string,"result"?: Json | null,"rpc"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"customers": {
                  Row: {
                    "active": boolean,"allow_over_limit": boolean,"created_at": string,"created_by": string | null,"credit_limit_cents": number | null,"id": string,"name": string,"notes": string | null,"phone": string | null,"province_code": string | null,"site": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"allow_over_limit"?: boolean,"created_at"?: string,"created_by"?: string | null,"credit_limit_cents"?: number | null,"id"?: string,"name": string,"notes"?: string | null,"phone"?: string | null,"province_code"?: string | null,"site"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"allow_over_limit"?: boolean,"created_at"?: string,"created_by"?: string | null,"credit_limit_cents"?: number | null,"id"?: string,"name"?: string,"notes"?: string | null,"phone"?: string | null,"province_code"?: string | null,"site"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "customers_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "customers_province_code_fkey"
      columns: ["province_code"]
isOneToOne: false
      referencedRelation: "provinces"
      referencedColumns: ["code"]
    }
                  ]
                },"deliveries": {
                  Row: {
                    "cancelled_at": string | null,"created_at": string,"created_by": string | null,"delivered_at": string | null,"delivery_date": string,"destination_province": string | null,"driver_id": string,"id": string,"number": string,"started_at": string | null,"status": Database["public"]['Enums']["delivery_status"],"truck_id": string,"updated_at": string,"assert_expenses_open": undefined | null
                  }
                  ComputedFields: "assert_expenses_open"
                  Insert: {
                    "cancelled_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"delivered_at"?: string | null,"delivery_date": string,"destination_province"?: string | null,"driver_id": string,"id"?: string,"number": string,"started_at"?: string | null,"status"?: Database["public"]['Enums']["delivery_status"],"truck_id": string,"updated_at"?: string
                  }
                  Update: {
                    "cancelled_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"delivered_at"?: string | null,"delivery_date"?: string,"destination_province"?: string | null,"driver_id"?: string,"id"?: string,"number"?: string,"started_at"?: string | null,"status"?: Database["public"]['Enums']["delivery_status"],"truck_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "deliveries_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "deliveries_destination_province_fkey"
      columns: ["destination_province"]
isOneToOne: false
      referencedRelation: "provinces"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "deliveries_driver_id_fkey"
      columns: ["driver_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "deliveries_truck_id_fkey"
      columns: ["truck_id"]
isOneToOne: false
      referencedRelation: "trucks"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_failures": {
                  Row: {
                    "created_at": string,"created_by": string | null,"delivery_id": string,"failed_at": string,"id": string,"invoice_id": string,"note": string | null,"outcome": string,"reason": string,"undone_at": string | null,"undone_by": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"delivery_id": string,"failed_at"?: string,"id"?: string,"invoice_id": string,"note"?: string | null,"outcome": string,"reason": string,"undone_at"?: string | null,"undone_by"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"delivery_id"?: string,"failed_at"?: string,"id"?: string,"invoice_id"?: string,"note"?: string | null,"outcome"?: string,"reason"?: string,"undone_at"?: string | null,"undone_by"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "delivery_failures_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_failures_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_failures_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_failures_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_profit"
      referencedColumns: ["delivery_id"]
    },{
      foreignKeyName: "delivery_failures_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_balances"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "delivery_failures_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_summaries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_failures_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_failures_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "report_lines"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "delivery_failures_undone_by_fkey"
      columns: ["undone_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_invoices": {
                  Row: {
                    "active": boolean,"created_at": string,"delivery_id": string,"id": string,"invoice_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"delivery_id": string,"id"?: string,"invoice_id": string,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"delivery_id"?: string,"id"?: string,"invoice_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "delivery_invoices_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_invoices_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_invoices_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_profit"
      referencedColumns: ["delivery_id"]
    },{
      foreignKeyName: "delivery_invoices_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_balances"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "delivery_invoices_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_summaries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_invoices_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_invoices_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "report_lines"
      referencedColumns: ["invoice_id"]
    }
                  ]
                },"delivery_stops": {
                  Row: {
                    "created_at": string,"customer_id": string,"delivery_id": string,"dropped_at": string | null,"dropped_by": string | null,"id": string,"seq": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"customer_id": string,"delivery_id": string,"dropped_at"?: string | null,"dropped_by"?: string | null,"id"?: string,"seq": number,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"customer_id"?: string,"delivery_id"?: string,"dropped_at"?: string | null,"dropped_by"?: string | null,"id"?: string,"seq"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "delivery_stops_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_stops_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_stops_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_stops_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_profit"
      referencedColumns: ["delivery_id"]
    },{
      foreignKeyName: "delivery_stops_dropped_by_fkey"
      columns: ["dropped_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"doc_sequences": {
                  Row: {
                    "doc_type": string,"last_value": number
                  }
                  ComputedFields: never
                  Insert: {
                    "doc_type": string,"last_value": number
                  }
                  Update: {
                    "doc_type"?: string,"last_value"?: number
                  }
                  Relationships: [
                    
                  ]
                },"exchange_rates": {
                  Row: {
                    "khr_per_usd": number,"rate_date": string,"set_at": string,"set_by": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "khr_per_usd": number,"rate_date": string,"set_at"?: string,"set_by"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "khr_per_usd"?: number,"rate_date"?: string,"set_at"?: string,"set_by"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "exchange_rates_set_by_fkey"
      columns: ["set_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"expenses": {
                  Row: {
                    "amount_minor": number,"base_cents": number,"category": Database["public"]['Enums']["expense_category"],"created_at": string,"created_by": string | null,"currency": Database["public"]['Enums']["currency_code"],"deleted_at": string | null,"deleted_by": string | null,"delivery_id": string | null,"description": string | null,"expense_date": string,"fx_rate": number,"id": string,"is_estimate": boolean,"overhead_kind": Database["public"]['Enums']["overhead_kind"] | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"base_cents": number,"category": Database["public"]['Enums']["expense_category"],"created_at"?: string,"created_by"?: string | null,"currency": Database["public"]['Enums']["currency_code"],"deleted_at"?: string | null,"deleted_by"?: string | null,"delivery_id"?: string | null,"description"?: string | null,"expense_date"?: string,"fx_rate": number,"id"?: string,"is_estimate"?: boolean,"overhead_kind"?: Database["public"]['Enums']["overhead_kind"] | null,"updated_at"?: string
                  }
                  Update: {
                    "amount_minor"?: number,"base_cents"?: number,"category"?: Database["public"]['Enums']["expense_category"],"created_at"?: string,"created_by"?: string | null,"currency"?: Database["public"]['Enums']["currency_code"],"deleted_at"?: string | null,"deleted_by"?: string | null,"delivery_id"?: string | null,"description"?: string | null,"expense_date"?: string,"fx_rate"?: number,"id"?: string,"is_estimate"?: boolean,"overhead_kind"?: Database["public"]['Enums']["overhead_kind"] | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "expenses_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_deleted_by_fkey"
      columns: ["deleted_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_profit"
      referencedColumns: ["delivery_id"]
    }
                  ]
                },"goods_receipts": {
                  Row: {
                    "created_at": string,"id": string,"note": string | null,"po_id": string,"received_at": string,"received_by": string | null,"short_action": Database["public"]['Enums']["short_action"] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"note"?: string | null,"po_id": string,"received_at"?: string,"received_by"?: string | null,"short_action"?: Database["public"]['Enums']["short_action"] | null
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"note"?: string | null,"po_id"?: string,"received_at"?: string,"received_by"?: string | null,"short_action"?: Database["public"]['Enums']["short_action"] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "goods_receipts_po_id_fkey"
      columns: ["po_id"]
isOneToOne: false
      referencedRelation: "po_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "goods_receipts_po_id_fkey"
      columns: ["po_id"]
isOneToOne: false
      referencedRelation: "purchase_orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "goods_receipts_received_by_fkey"
      columns: ["received_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"invoice_lines": {
                  Row: {
                    "created_at": string,"id": string,"invoice_id": string,"line_total_minor": number,"product_id": string,"qty": number,"sort": number,"unit_cost_delivered": number | null,"unit_cost_snapshot": number,"unit_price_minor": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"invoice_id": string,"line_total_minor": number,"product_id": string,"qty": number,"sort"?: number,"unit_cost_delivered"?: number | null,"unit_cost_snapshot"?: number,"unit_price_minor": number
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"invoice_id"?: string,"line_total_minor"?: number,"product_id"?: string,"qty"?: number,"sort"?: number,"unit_cost_delivered"?: number | null,"unit_cost_snapshot"?: number,"unit_price_minor"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_balances"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_summaries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "report_lines"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "invoice_lines_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "product_stock"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoice_lines_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    }
                  ]
                },"invoices": {
                  Row: {
                    "created_at": string,"created_by": string | null,"currency": Database["public"]['Enums']["currency_code"],"customer_id": string,"discount_minor": number,"due_date": string,"fx_rate": number,"id": string,"invoice_date": string,"is_opening": boolean,"note": string | null,"number": string,"over_credit_limit": boolean,"rounding_minor": number,"status": Database["public"]['Enums']["invoice_status"],"subtotal_minor": number,"terms": Database["public"]['Enums']["payment_terms"],"total_base_cents": number,"total_minor": number,"updated_at": string,"void_reason": string | null,"voided_at": string | null,"voided_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"currency"?: Database["public"]['Enums']["currency_code"],"customer_id": string,"discount_minor"?: number,"due_date": string,"fx_rate": number,"id"?: string,"invoice_date"?: string,"is_opening"?: boolean,"note"?: string | null,"number": string,"over_credit_limit"?: boolean,"rounding_minor"?: number,"status"?: Database["public"]['Enums']["invoice_status"],"subtotal_minor": number,"terms"?: Database["public"]['Enums']["payment_terms"],"total_base_cents": number,"total_minor": number,"updated_at"?: string,"void_reason"?: string | null,"voided_at"?: string | null,"voided_by"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"currency"?: Database["public"]['Enums']["currency_code"],"customer_id"?: string,"discount_minor"?: number,"due_date"?: string,"fx_rate"?: number,"id"?: string,"invoice_date"?: string,"is_opening"?: boolean,"note"?: string | null,"number"?: string,"over_credit_limit"?: boolean,"rounding_minor"?: number,"status"?: Database["public"]['Enums']["invoice_status"],"subtotal_minor"?: number,"terms"?: Database["public"]['Enums']["payment_terms"],"total_base_cents"?: number,"total_minor"?: number,"updated_at"?: string,"void_reason"?: string | null,"voided_at"?: string | null,"voided_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "invoices_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoices_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoices_voided_by_fkey"
      columns: ["voided_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"payments": {
                  Row: {
                    "amount_in_invoice_currency_minor": number,"amount_minor": number,"base_cents": number,"created_at": string,"created_by": string | null,"currency": Database["public"]['Enums']["currency_code"],"fx_rate": number,"id": string,"invoice_id": string,"method": Database["public"]['Enums']["payment_method"],"note": string | null,"paid_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_in_invoice_currency_minor": number,"amount_minor": number,"base_cents": number,"created_at"?: string,"created_by"?: string | null,"currency": Database["public"]['Enums']["currency_code"],"fx_rate": number,"id"?: string,"invoice_id": string,"method": Database["public"]['Enums']["payment_method"],"note"?: string | null,"paid_at"?: string
                  }
                  Update: {
                    "amount_in_invoice_currency_minor"?: number,"amount_minor"?: number,"base_cents"?: number,"created_at"?: string,"created_by"?: string | null,"currency"?: Database["public"]['Enums']["currency_code"],"fx_rate"?: number,"id"?: string,"invoice_id"?: string,"method"?: Database["public"]['Enums']["payment_method"],"note"?: string | null,"paid_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payments_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payments_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_balances"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "payments_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_summaries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payments_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payments_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "report_lines"
      referencedColumns: ["invoice_id"]
    }
                  ]
                },"po_landed_costs": {
                  Row: {
                    "amount_minor": number,"created_at": string,"id": string,"kind": string,"po_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"created_at"?: string,"id"?: string,"kind": string,"po_id": string
                  }
                  Update: {
                    "amount_minor"?: number,"created_at"?: string,"id"?: string,"kind"?: string,"po_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "po_landed_costs_po_id_fkey"
      columns: ["po_id"]
isOneToOne: false
      referencedRelation: "po_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "po_landed_costs_po_id_fkey"
      columns: ["po_id"]
isOneToOne: false
      referencedRelation: "purchase_orders"
      referencedColumns: ["id"]
    }
                  ]
                },"po_lines": {
                  Row: {
                    "created_at": string,"id": string,"line_total_minor": number,"po_id": string,"product_id": string,"qty_cancelled": number,"qty_ordered": number,"qty_received": number,"sort": number,"unit_price_minor": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"line_total_minor": number,"po_id": string,"product_id": string,"qty_cancelled"?: number,"qty_ordered": number,"qty_received"?: number,"sort"?: number,"unit_price_minor": number
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"line_total_minor"?: number,"po_id"?: string,"product_id"?: string,"qty_cancelled"?: number,"qty_ordered"?: number,"qty_received"?: number,"sort"?: number,"unit_price_minor"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "po_lines_po_id_fkey"
      columns: ["po_id"]
isOneToOne: false
      referencedRelation: "po_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "po_lines_po_id_fkey"
      columns: ["po_id"]
isOneToOne: false
      referencedRelation: "purchase_orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "po_lines_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "product_stock"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "po_lines_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    }
                  ]
                },"products": {
                  Row: {
                    "active": boolean,"allow_sell_without_stock": boolean,"avg_cost": number,"category": Database["public"]['Enums']["product_category"],"created_at": string,"created_by": string | null,"default_supplier_id": string | null,"id": string,"last_buy_cost": number,"name_en": string,"name_km": string | null,"reorder_level": number,"sell_price_cents": number,"sku": string | null,"unit": Database["public"]['Enums']["product_unit"],"updated_at": string,"weight_kg": number
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"allow_sell_without_stock"?: boolean,"avg_cost"?: number,"category"?: Database["public"]['Enums']["product_category"],"created_at"?: string,"created_by"?: string | null,"default_supplier_id"?: string | null,"id"?: string,"last_buy_cost"?: number,"name_en": string,"name_km"?: string | null,"reorder_level"?: number,"sell_price_cents": number,"sku"?: string | null,"unit": Database["public"]['Enums']["product_unit"],"updated_at"?: string,"weight_kg": number
                  }
                  Update: {
                    "active"?: boolean,"allow_sell_without_stock"?: boolean,"avg_cost"?: number,"category"?: Database["public"]['Enums']["product_category"],"created_at"?: string,"created_by"?: string | null,"default_supplier_id"?: string | null,"id"?: string,"last_buy_cost"?: number,"name_en"?: string,"name_km"?: string | null,"reorder_level"?: number,"sell_price_cents"?: number,"sku"?: string | null,"unit"?: Database["public"]['Enums']["product_unit"],"updated_at"?: string,"weight_kg"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "products_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "products_default_supplier_id_fkey"
      columns: ["default_supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "active": boolean,"can_see_costs": boolean,"created_at": string,"full_name": string,"id": string,"phone": string | null,"role": Database["public"]['Enums']["app_role"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"can_see_costs"?: boolean,"created_at"?: string,"full_name"?: string,"id": string,"phone"?: string | null,"role"?: Database["public"]['Enums']["app_role"],"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"can_see_costs"?: boolean,"created_at"?: string,"full_name"?: string,"id"?: string,"phone"?: string | null,"role"?: Database["public"]['Enums']["app_role"],"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"provinces": {
                  Row: {
                    "code": string,"name_en": string,"name_km": string,"sort": number
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"name_en": string,"name_km": string,"sort"?: number
                  }
                  Update: {
                    "code"?: string,"name_en"?: string,"name_km"?: string,"sort"?: number
                  }
                  Relationships: [
                    
                  ]
                },"purchase_orders": {
                  Row: {
                    "created_at": string,"created_by": string | null,"currency": Database["public"]['Enums']["currency_code"],"expected_date": string | null,"fx_rate": number,"id": string,"landed_minor": number,"note": string | null,"number": string,"order_date": string,"payable_minor": number,"rounding_minor": number,"sent_at": string | null,"short_action": Database["public"]['Enums']["short_action"] | null,"status": Database["public"]['Enums']["po_status"],"subtotal_minor": number,"supplier_id": string,"terms": Database["public"]['Enums']["payment_terms"],"total_base_cents": number,"total_minor": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"currency"?: Database["public"]['Enums']["currency_code"],"expected_date"?: string | null,"fx_rate": number,"id"?: string,"landed_minor"?: number,"note"?: string | null,"number": string,"order_date"?: string,"payable_minor": number,"rounding_minor"?: number,"sent_at"?: string | null,"short_action"?: Database["public"]['Enums']["short_action"] | null,"status"?: Database["public"]['Enums']["po_status"],"subtotal_minor": number,"supplier_id": string,"terms"?: Database["public"]['Enums']["payment_terms"],"total_base_cents": number,"total_minor": number,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"currency"?: Database["public"]['Enums']["currency_code"],"expected_date"?: string | null,"fx_rate"?: number,"id"?: string,"landed_minor"?: number,"note"?: string | null,"number"?: string,"order_date"?: string,"payable_minor"?: number,"rounding_minor"?: number,"sent_at"?: string | null,"short_action"?: Database["public"]['Enums']["short_action"] | null,"status"?: Database["public"]['Enums']["po_status"],"subtotal_minor"?: number,"supplier_id"?: string,"terms"?: Database["public"]['Enums']["payment_terms"],"total_base_cents"?: number,"total_minor"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "purchase_orders_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "purchase_orders_supplier_id_fkey"
      columns: ["supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["id"]
    }
                  ]
                },"receipt_lines": {
                  Row: {
                    "created_at": string,"id": string,"landed_unit_cost": number,"note": string | null,"po_line_id": string,"qty_received": number,"receipt_id": string,"short_qty": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"landed_unit_cost": number,"note"?: string | null,"po_line_id": string,"qty_received": number,"receipt_id": string,"short_qty"?: number
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"landed_unit_cost"?: number,"note"?: string | null,"po_line_id"?: string,"qty_received"?: number,"receipt_id"?: string,"short_qty"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "receipt_lines_po_line_id_fkey"
      columns: ["po_line_id"]
isOneToOne: false
      referencedRelation: "po_lines"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "receipt_lines_receipt_id_fkey"
      columns: ["receipt_id"]
isOneToOne: false
      referencedRelation: "goods_receipts"
      referencedColumns: ["id"]
    }
                  ]
                },"stock_movements": {
                  Row: {
                    "created_at": string,"created_by": string | null,"id": string,"moved_at": string,"note": string | null,"product_id": string,"qty": number,"reason": Database["public"]['Enums']["stock_reason"],"ref_id": string | null,"ref_type": string | null,"unit_cost": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"moved_at"?: string,"note"?: string | null,"product_id": string,"qty": number,"reason": Database["public"]['Enums']["stock_reason"],"ref_id"?: string | null,"ref_type"?: string | null,"unit_cost"?: number
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"moved_at"?: string,"note"?: string | null,"product_id"?: string,"qty"?: number,"reason"?: Database["public"]['Enums']["stock_reason"],"ref_id"?: string | null,"ref_type"?: string | null,"unit_cost"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "stock_movements_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_movements_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "product_stock"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_movements_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    }
                  ]
                },"stock_reservations": {
                  Row: {
                    "created_at": string,"id": string,"invoice_line_id": string,"product_id": string,"qty": number,"released_at": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"invoice_line_id": string,"product_id": string,"qty": number,"released_at"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"invoice_line_id"?: string,"product_id"?: string,"qty"?: number,"released_at"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "stock_reservations_invoice_line_fkey"
      columns: ["invoice_line_id"]
isOneToOne: true
      referencedRelation: "delivery_load"
      referencedColumns: ["line_id"]
    },{
      foreignKeyName: "stock_reservations_invoice_line_fkey"
      columns: ["invoice_line_id"]
isOneToOne: true
      referencedRelation: "invoice_line_details"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_reservations_invoice_line_fkey"
      columns: ["invoice_line_id"]
isOneToOne: true
      referencedRelation: "invoice_lines"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_reservations_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "product_stock"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_reservations_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    }
                  ]
                },"supplier_payments": {
                  Row: {
                    "amount_minor": number,"base_cents": number,"created_at": string,"created_by": string | null,"currency": Database["public"]['Enums']["currency_code"],"fx_rate": number,"id": string,"method": Database["public"]['Enums']["payment_method"],"note": string | null,"paid_at": string,"po_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"base_cents": number,"created_at"?: string,"created_by"?: string | null,"currency": Database["public"]['Enums']["currency_code"],"fx_rate": number,"id"?: string,"method": Database["public"]['Enums']["payment_method"],"note"?: string | null,"paid_at"?: string,"po_id": string
                  }
                  Update: {
                    "amount_minor"?: number,"base_cents"?: number,"created_at"?: string,"created_by"?: string | null,"currency"?: Database["public"]['Enums']["currency_code"],"fx_rate"?: number,"id"?: string,"method"?: Database["public"]['Enums']["payment_method"],"note"?: string | null,"paid_at"?: string,"po_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supplier_payments_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supplier_payments_po_id_fkey"
      columns: ["po_id"]
isOneToOne: false
      referencedRelation: "po_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supplier_payments_po_id_fkey"
      columns: ["po_id"]
isOneToOne: false
      referencedRelation: "purchase_orders"
      referencedColumns: ["id"]
    }
                  ]
                },"suppliers": {
                  Row: {
                    "active": boolean,"created_at": string,"created_by": string | null,"default_currency": Database["public"]['Enums']["currency_code"],"default_terms": Database["public"]['Enums']["payment_terms"],"id": string,"name": string,"phone": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"created_by"?: string | null,"default_currency"?: Database["public"]['Enums']["currency_code"],"default_terms"?: Database["public"]['Enums']["payment_terms"],"id"?: string,"name": string,"phone"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"created_by"?: string | null,"default_currency"?: Database["public"]['Enums']["currency_code"],"default_terms"?: Database["public"]['Enums']["payment_terms"],"id"?: string,"name"?: string,"phone"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "suppliers_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"trucks": {
                  Row: {
                    "active": boolean,"created_at": string,"id": string,"label": string | null,"plate": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"id"?: string,"label"?: string | null,"plate": string,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"id"?: string,"label"?: string | null,"plate"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "customer_balances": {
                  Row: {
                    "balance_base_cents": number | null,"customer_id": string,"open_invoices": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "invoices_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_failure_list": {
                  Row: {
                    "customer_id": string,"customer_name": string,"delivery_id": string,"failed_at": string,"failed_by_name": string | null,"id": string,"invoice_id": string,"invoice_number": string,"note": string | null,"outcome": string,"reason": string,"undone_at": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "delivery_failures_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_failures_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_failures_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_profit"
      referencedColumns: ["delivery_id"]
    },{
      foreignKeyName: "delivery_failures_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_balances"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "delivery_failures_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_summaries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_failures_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_failures_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "report_lines"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "invoices_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_list": {
                  Row: {
                    "created_at": string,"created_by": string | null,"delivered_at": string | null,"delivery_date": string,"destination_province": string | null,"driver_id": string,"driver_name": string,"id": string,"number": string,"started_at": string | null,"status": Database["public"]['Enums']["delivery_status"],"truck_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "deliveries_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "deliveries_destination_province_fkey"
      columns: ["destination_province"]
isOneToOne: false
      referencedRelation: "provinces"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "deliveries_driver_id_fkey"
      columns: ["driver_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "deliveries_truck_id_fkey"
      columns: ["truck_id"]
isOneToOne: false
      referencedRelation: "trucks"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_load": {
                  Row: {
                    "active": boolean,"customer_id": string,"delivery_id": string,"invoice_id": string,"invoice_number": string,"line_id": string,"product_id": string,"qty": number,"sort": number,"unit_cost": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "delivery_invoices_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_invoices_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_invoices_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_profit"
      referencedColumns: ["delivery_id"]
    },{
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_balances"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_summaries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "report_lines"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "invoice_lines_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "product_stock"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoice_lines_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoices_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_profit": {
                  Row: {
                    "allocation_method": string | null,"cogs_base_cents": number | null,"delivery_id": string,"load_kg": number | null,"profit_base_cents": number | null,"revenue_base_cents": number | null,"trip_cost_base_cents": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"delivery_stop_details": {
                  Row: {
                    "customer_id": string,"customer_name": string,"customer_phone": string | null,"customer_province": string | null,"customer_site": string | null,"delivery_id": string,"dropped_at": string | null,"id": string,"seq": number,"updated_at": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "customers_province_code_fkey"
      columns: ["customer_province"]
isOneToOne: false
      referencedRelation: "provinces"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "delivery_stops_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_stops_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_stops_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_stops_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_profit"
      referencedColumns: ["delivery_id"]
    }
                  ]
                },"invoice_balances": {
                  Row: {
                    "balance_base_cents": number | null,"balance_minor": number | null,"invoice_id": string,"paid_minor": number | null,"status": Database["public"]['Enums']["invoice_status"],"total_minor": number
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"invoice_line_details": {
                  Row: {
                    "created_at": string,"id": string,"invoice_id": string,"line_total_minor": number,"product_id": string,"qty": number,"sort": number,"unit_cost_snapshot": number | null,"unit_price_minor": number
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_balances"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_summaries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoice_lines_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "report_lines"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "invoice_lines_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "product_stock"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoice_lines_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    }
                  ]
                },"invoice_summaries": {
                  Row: {
                    "balance_base_cents": number | null,"balance_minor": number | null,"created_at": string,"created_by": string | null,"currency": Database["public"]['Enums']["currency_code"],"customer_id": string,"discount_minor": number,"due_date": string,"fx_rate": number,"id": string,"invoice_date": string,"is_opening": boolean,"note": string | null,"number": string,"over_credit_limit": boolean,"paid_minor": number | null,"rounding_minor": number,"status": Database["public"]['Enums']["invoice_status"],"subtotal_minor": number,"terms": Database["public"]['Enums']["payment_terms"],"total_base_cents": number,"total_minor": number,"updated_at": string,"void_reason": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "invoices_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoices_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    }
                  ]
                },"invoice_trip_allocation": {
                  Row: {
                    "alloc_base_cents": number | null,"allocation_method": string | null,"cogs_base_cents": number | null,"delivery_id": string,"invoice_id": string,"load_kg": number | null,"revenue_base_cents": number
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "delivery_invoices_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_invoices_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_invoices_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "delivery_profit"
      referencedColumns: ["delivery_id"]
    },{
      foreignKeyName: "delivery_invoices_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_balances"
      referencedColumns: ["invoice_id"]
    },{
      foreignKeyName: "delivery_invoices_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoice_summaries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_invoices_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_invoices_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "report_lines"
      referencedColumns: ["invoice_id"]
    }
                  ]
                },"pnl_daily": {
                  Row: {
                    "cogs_base_cents": number | null,"day": string | null,"fuel_base_cents": number | null,"invoices": number | null,"loading_base_cents": number | null,"net_base_cents": number | null,"other_trip_base_cents": number | null,"overhead_base_cents": number | null,"revenue_base_cents": number | null,"unloading_base_cents": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"po_list": {
                  Row: {
                    "created_at": string,"created_by": string | null,"currency": Database["public"]['Enums']["currency_code"],"expected_date": string | null,"fx_rate": number,"id": string,"landed": Json | null,"landed_minor": number | null,"lines": Json | null,"note": string | null,"number": string,"order_date": string,"owed_base_cents": number | null,"owed_minor": number | null,"paid_minor": number | null,"payable_minor": number | null,"payments": Json | null,"receipts": Json | null,"rounding_minor": number | null,"short_action": Database["public"]['Enums']["short_action"] | null,"status": Database["public"]['Enums']["po_status"],"subtotal_minor": number | null,"supplier_id": string,"terms": Database["public"]['Enums']["payment_terms"],"total_minor": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "purchase_orders_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "purchase_orders_supplier_id_fkey"
      columns: ["supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["id"]
    }
                  ]
                },"product_stock": {
                  Row: {
                    "active": boolean,"allow_sell_without_stock": boolean,"available": number | null,"avg_cost": number | null,"category": Database["public"]['Enums']["product_category"],"default_supplier_id": string | null,"id": string,"is_low": boolean | null,"last_buy_cost": number | null,"name_en": string,"name_km": string | null,"on_hand": number | null,"reorder_level": number,"reserved": number | null,"sell_price_cents": number,"sku": string | null,"unit": Database["public"]['Enums']["product_unit"],"updated_at": string,"weight_kg": number
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "products_default_supplier_id_fkey"
      columns: ["default_supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["id"]
    }
                  ]
                },"report_lines": {
                  Row: {
                    "cogs_base_cents": number | null,"customer_id": string,"day": string,"invoice_id": string,"product_id": string,"qty": number,"revenue_base_cents": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "invoice_lines_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "product_stock"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoice_lines_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoices_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "add_overhead_expense":
{ Args: { "p_idempotency_key": string,"p_payload": Json }; Returns: Json
                           },
"add_supplier_payment":
{ Args: { "p_paid_at": string,"p_pay": Json,"p_po": Omit<Database["public"]['Tables']["purchase_orders"]['Row'], Database["public"]['Tables']["purchase_orders"]['ComputedFields']> }; Returns: number
                           },
"add_trip_expense":
{ Args: { "p_idempotency_key": string,"p_payload": Json }; Returns: Json
                           },
"adjust_stock":
{ Args: { "p_idempotency_key": string,"p_note": string,"p_product_id": string,"p_qty": number,"p_reason": Database["public"]['Enums']["stock_reason"] }; Returns: Json
                           },
"apply_payments":
{ Args: { "p_invoice_id": string,"p_paid_at": string,"p_payments": Json }; Returns: number
                           },
"assert_expenses_open":
{ Args: { "p_d": Omit<Database["public"]['Tables']["deliveries"]['Row'], Database["public"]['Tables']["deliveries"]['ComputedFields']> }; Returns: undefined
                           },
"auth_role":
{ Args: Record<PropertyKey, never>; Returns: Database["public"]['Enums']["app_role"]
                           },
"business_today":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"can_see_costs":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"can_see_delivery":
{ Args: { "p_driver_id": string }; Returns: boolean
                           },
"can_see_reports":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"cancel_delivery":
{ Args: { "p_delivery_id": string }; Returns: Json
                           },
"cancel_purchase_order":
{ Args: { "p_id": string }; Returns: Json
                           },
"create_delivery":
{ Args: { "p_idempotency_key": string,"p_payload": Json }; Returns: Json
                           },
"create_invoice":
{ Args: { "p_idempotency_key": string,"p_payload": Json }; Returns: Json
                           },
"create_purchase_order":
{ Args: { "p_idempotency_key": string,"p_payload": Json }; Returns: Json
                           },
"current_rate":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"delete_expense":
{ Args: { "p_id": string }; Returns: Json
                           },
"due_date_for":
{ Args: { "p_date": string,"p_terms": Database["public"]['Enums']["payment_terms"] }; Returns: string
                           },
"from_base_cents":
{ Args: { "p_cents": number,"p_currency": Database["public"]['Enums']["currency_code"],"p_rate": number }; Returns: number
                           },
"has_role":
{ Args: { "p_roles": (Database["public"]['Enums']["app_role"])[] }; Returns: boolean
                           },
"import_open_invoice":
{ Args: { "p_idempotency_key": string,"p_payload": Json }; Returns: Json
                           },
"invoice_status_for":
{ Args: { "p_paid_minor": number,"p_total_minor": number }; Returns: Database["public"]['Enums']["invoice_status"]
                           },
"is_owner":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"landed_unit_cost":
{ Args: { "p_currency": Database["public"]['Enums']["currency_code"],"p_landed_minor": number,"p_price_minor": number,"p_rate": number,"p_subtotal_minor": number }; Returns: number
                           },
"line_cogs_cents":
{ Args: { "p_qty": number,"p_unit_cost": number }; Returns: number
                           },
"list_users":
{ Args: Record<PropertyKey, never>; Returns: {
              "active": boolean,"can_see_costs": boolean,"created_at": string,"email": string,"full_name": string,"has_profile": boolean,"id": string,"last_sign_in_at": string,"phone": string,"role": Database["public"]['Enums']["app_role"]
            }[]
                           },
"lock_delivery":
{ Args: { "p_delivery_id": string,"p_driver_ok": boolean }; Returns: {
              "cancelled_at": string | null,
"created_at": string,
"created_by": string | null,
"delivered_at": string | null,
"delivery_date": string,
"destination_province": string | null,
"driver_id": string,
"id": string,
"number": string,
"started_at": string | null,
"status": Database["public"]['Enums']["delivery_status"],
"truck_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "deliveries"
        isOneToOne: true
        isSetofReturn: false
      } },
"lock_po":
{ Args: { "p_po_id": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"currency": Database["public"]['Enums']["currency_code"],
"expected_date": string | null,
"fx_rate": number,
"id": string,
"landed_minor": number,
"note": string | null,
"number": string,
"order_date": string,
"payable_minor": number,
"rounding_minor": number,
"sent_at": string | null,
"short_action": Database["public"]['Enums']["short_action"] | null,
"status": Database["public"]['Enums']["po_status"],
"subtotal_minor": number,
"supplier_id": string,
"terms": Database["public"]['Enums']["payment_terms"],
"total_base_cents": number,
"total_minor": number,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "purchase_orders"
        isOneToOne: true
        isSetofReturn: false
      } },
"mark_not_delivered":
{ Args: { "p_idempotency_key": string,"p_payload": Json }; Returns: Json
                           },
"mark_stop_dropped":
{ Args: { "p_at"?: string,"p_dropped": boolean,"p_stop_id": string }; Returns: Json
                           },
"mutation_result":
{ Args: { "p_key": string,"p_rpc": string }; Returns: Json
                           },
"next_doc_number":
{ Args: { "p_type": string }; Returns: string
                           },
"pay_supplier":
{ Args: { "p_idempotency_key": string,"p_payload": Json,"p_po_id": string }; Returns: Json
                           },
"profit_by_customer":
{ Args: { "p_from": string,"p_to": string }; Returns: {
              "cogs_base_cents": number,"customer_id": string,"invoices": number,"name": string,"net_base_cents": number,"owed_base_cents": number,"revenue_base_cents": number,"trip_base_cents": number
            }[]
                           },
"profit_by_product":
{ Args: { "p_from": string,"p_to": string }; Returns: {
              "cogs_base_cents": number,"name_en": string,"name_km": string,"product_id": string,"qty": number,"revenue_base_cents": number,"sku": string,"unit": Database["public"]['Enums']["product_unit"]
            }[]
                           },
"profit_by_trip":
{ Args: { "p_from": string,"p_to": string }; Returns: {
              "cogs_base_cents": number,"delivery_date": string,"delivery_id": string,"driver_name": string,"has_estimate": boolean,"invoices": number,"load_kg": number,"number": string,"province_code": string,"province_en": string,"province_km": string,"returned": number,"revenue_base_cents": number,"status": Database["public"]['Enums']["delivery_status"],"stops": number,"trip_base_cents": number,"truck_plate": string,"weight_missing": boolean
            }[]
                           },
"rate_on":
{ Args: { "p_date": string }; Returns: number
                           },
"receive_goods":
{ Args: { "p_idempotency_key": string,"p_lines": Json,"p_note"?: string,"p_po_id": string,"p_receipt_id"?: string,"p_received_at"?: string,"p_short_action"?: Database["public"]['Enums']["short_action"] }; Returns: Json
                           },
"record_payment":
{ Args: { "p_idempotency_key": string,"p_invoice_id": string,"p_paid_at"?: string,"p_payments": Json }; Returns: Json
                           },
"reorder_stops":
{ Args: { "p_customer_ids": (string)[],"p_delivery_id": string }; Returns: Json
                           },
"round_khr":
{ Args: { "p_amount_minor": number,"p_step"?: number }; Returns: number
                           },
"save_trip_expense":
{ Args: { "p_delivery_id": string,"p_exp": Json,"p_is_estimate": boolean }; Returns: {
              "amount_minor": number,
"base_cents": number,
"category": Database["public"]['Enums']["expense_category"],
"created_at": string,
"created_by": string | null,
"currency": Database["public"]['Enums']["currency_code"],
"deleted_at": string | null,
"deleted_by": string | null,
"delivery_id": string | null,
"description": string | null,
"expense_date": string,
"fx_rate": number,
"id": string,
"is_estimate": boolean,
"overhead_kind": Database["public"]['Enums']["overhead_kind"] | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "expenses"
        isOneToOne: true
        isSetofReturn: false
      } },
"save_user":
{ Args: { "p_active": boolean,"p_can_see_costs": boolean,"p_full_name": string,"p_role": Database["public"]['Enums']["app_role"],"p_user_id": string }; Returns: Json
                           },
"send_purchase_order":
{ Args: { "p_id": string }; Returns: Json
                           },
"set_delivery_destination":
{ Args: { "p_delivery_id": string,"p_province": string }; Returns: Json
                           },
"set_delivery_status":
{ Args: { "p_at"?: string,"p_delivery_id": string,"p_status": Database["public"]['Enums']["delivery_status"] }; Returns: Json
                           },
"set_exchange_rate":
{ Args: { "p_date": string,"p_rate": number }; Returns: Json
                           },
"store_mutation":
{ Args: { "p_key": string,"p_result": Json,"p_rpc": string }; Returns: undefined
                           },
"to_base_cents":
{ Args: { "p_amount_minor": number,"p_currency": Database["public"]['Enums']["currency_code"],"p_rate": number }; Returns: number
                           },
"undo_not_delivered":
{ Args: { "p_failure_id": string }; Returns: Json
                           },
"upsert_customer":
{ Args: { "p_idempotency_key": string,"p_payload": Json }; Returns: Json
                           },
"upsert_product":
{ Args: { "p_idempotency_key": string,"p_payload": Json }; Returns: Json
                           },
"void_invoice":
{ Args: { "p_idempotency_key": string,"p_invoice_id": string,"p_reason": string }; Returns: Json
                           },
"weighted_avg_cost":
{ Args: { "p_old_avg": number,"p_on_hand": number,"p_qty": number,"p_unit_cost": number }; Returns: number
                           }
          }
          Enums: {
            "app_role": "owner"|"office"|"sales"|"warehouse"|"driver","currency_code": "USD"|"KHR","delivery_status": "scheduled"|"on_the_road"|"delivered"|"cancelled","expense_category": "fuel"|"loading"|"unloading"|"other"|"overhead","invoice_status": "unpaid"|"partial"|"paid"|"void","overhead_kind": "rent"|"wages"|"utilities"|"maintenance"|"other","payment_method": "cash"|"bank_transfer"|"mobile_payment"|"cheque","payment_terms": "on_receipt"|"days_7"|"days_15"|"days_30"|"pay_on_delivery"|"pay_in_advance","po_status": "draft"|"ordered"|"partially_received"|"received"|"closed_short"|"cancelled","product_category": "cement"|"aggregates"|"steel"|"masonry"|"roofing"|"other","product_unit": "bag"|"m3"|"ton"|"kg"|"pc"|"sheet"|"roll"|"lot","short_action": "backorder"|"close_short","stock_reason": "opening"|"purchase"|"sale"|"adjustment"|"damaged"|"customer_return"|"internal_use"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "app_role": ["owner", "office", "sales", "warehouse", "driver"],"currency_code": ["USD", "KHR"],"delivery_status": ["scheduled", "on_the_road", "delivered", "cancelled"],"expense_category": ["fuel", "loading", "unloading", "other", "overhead"],"invoice_status": ["unpaid", "partial", "paid", "void"],"overhead_kind": ["rent", "wages", "utilities", "maintenance", "other"],"payment_method": ["cash", "bank_transfer", "mobile_payment", "cheque"],"payment_terms": ["on_receipt", "days_7", "days_15", "days_30", "pay_on_delivery", "pay_in_advance"],"po_status": ["draft", "ordered", "partially_received", "received", "closed_short", "cancelled"],"product_category": ["cement", "aggregates", "steel", "masonry", "roofing", "other"],"product_unit": ["bag", "m3", "ton", "kg", "pc", "sheet", "roll", "lot"],"short_action": ["backorder", "close_short"],"stock_reason": ["opening", "purchase", "sale", "adjustment", "damaged", "customer_return", "internal_use"]
          }
        }
} as const
