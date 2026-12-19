// Cliente de datos para AWS AppSync (GraphQL) vía fetch.
// Configura las variables de entorno NEXT_PUBLIC_APPSYNC_ENDPOINT y
// NEXT_PUBLIC_APPSYNC_API_KEY (ver .env.example).

const endpoint = process.env.NEXT_PUBLIC_APPSYNC_ENDPOINT
const apiKey = process.env.NEXT_PUBLIC_APPSYNC_API_KEY

export interface GraphQLResponse {
  data?: Record<string, unknown>
  errors?: { message: string }[]
}

async function graphql(query: string, variables?: Record<string, unknown>): Promise<GraphQLResponse> {
  if (!endpoint || !apiKey) {
    throw new Error('Faltan NEXT_PUBLIC_APPSYNC_ENDPOINT o NEXT_PUBLIC_APPSYNC_API_KEY')
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
    },
    body: JSON.stringify({ query, variables }),
  })
  const json = (await response.json()) as GraphQLResponse
  if (json.errors && json.errors.length > 0) {
    throw new Error(json.errors.map(error => error.message).join(', '))
  }
  return json
}

// ---------- Consultas ----------

export async function getProducts(): Promise<any[]> {
  const query = `
    query {
      products {
        id
        name
        sku
        barcode
        category
        price
        cost
        vat
        stock
        minimumStock
        color
        icon
        module
        baseUnit
        laboratory
        activeIngredient
        saleCondition
        presentations { label factor price }
        lots { id expiry quantity status }
      }
    }
  `
  const result = await graphql(query)
  return ((result.data?.products as any[]) ?? [])
}

export async function getKardexEntries(): Promise<any[]> {
  const query = `
    query {
      kardexEntries {
        id
        date
        kind
        detail
        quantity
        unitCost
        balance
      }
    }
  `
  const result = await graphql(query)
  return ((result.data?.kardexEntries as any[]) ?? [])
}

export async function getPurchaseEntries(): Promise<any[]> {
  const query = `
    query {
      purchaseEntries {
        id
        supplier
        product
        presentation
        baseUnits
        total
        date
      }
    }
  `
  const result = await graphql(query)
  return ((result.data?.purchaseEntries as any[]) ?? [])
}

export async function getSifenDocuments(): Promise<any[]> {
  const query = `
    query {
      sifenDocuments {
        id
        state
        cdc
        number
        customer
        ruc
        total
        date
      }
    }
  `
  const result = await graphql(query)
  return ((result.data?.sifenDocuments as any[]) ?? [])
}

// ---------- Mutaciones (ejemplo: crear producto) ----------

export async function createProduct(input: Record<string, unknown>): Promise<any> {
  const query = `
    mutation CreateProduct($input: ProductInput!) {
      createProduct(input: $input) {
        id
        name
        sku
      }
    }
  `
  const result = await graphql(query, { input })
  return ((result.data?.createProduct as any) ?? null)
}
