import { requireAccess } from "@/lib/api-guard"
import { writeEventLog } from "@/lib/audit/server"
import prisma from "@/lib/prisma"
import { type NextRequest, NextResponse } from "next/server"
import fs from "fs"
import path from "path"

const CLIENTS_FILE = path.join(process.cwd(), "public", "exports", "clients.json")

// Read all clients from the single JSON file
function readClients() {
  if (!fs.existsSync(CLIENTS_FILE)) {
    return []
  }
  const fileContent = fs.readFileSync(CLIENTS_FILE, "utf-8")
  const data = JSON.parse(fileContent)
  return data.clients || []
}

// Write all clients to the single JSON file
function writeClients(clients: any[]) {
  const exportDir = path.dirname(CLIENTS_FILE)
  if (!fs.existsSync(exportDir)) {
    fs.mkdirSync(exportDir, { recursive: true })
  }

  const data = { clients, lastUpdated: new Date().toISOString() }
  fs.writeFileSync(CLIENTS_FILE, JSON.stringify(data, null, 2))
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const clients = readClients()
    const client = clients.find((c: any) => c.id === id)

    if (!client || client.status === "deleted") {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    return NextResponse.json({ client })
  } catch (error) {
    console.error("Error fetching client:", error)
    return NextResponse.json({ error: "Failed to fetch client" }, { status: 500 })
  }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const updatedData = await req.json()
    if (updatedData.status === "deleted") return NextResponse.json({ error: "Invalid status" }, { status: 400 })
    const clients = readClients()

    const clientIndex = clients.findIndex((c: any) => c.id === id)

    if (clientIndex === -1 || clients[clientIndex].status === "deleted") {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    // Update the client with new data, preserving the original createdAt
    const updatedClient = {
      ...clients[clientIndex],
      ...updatedData,
      id, // Ensure ID doesn't change
      updatedAt: new Date().toISOString(),
    }

    clients[clientIndex] = updatedClient
    writeClients(clients)

    return NextResponse.json({ success: true, client: updatedClient })
  } catch (error) {
    console.error("Error updating client:", error)
    return NextResponse.json({ error: "Failed to update client" }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireAccess({ permissions: ["client_card_delete"] })
    if (actor instanceof NextResponse) return actor
    const { id } = await params
    const clients = readClients()

    const clientIndex = clients.findIndex((c: any) => c.id === id)

    if (clientIndex === -1 || clients[clientIndex].status === "deleted") {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    clients[clientIndex].status = "deleted"
    writeClients(clients)
    await writeEventLog(prisma, {
      entityType: "ExportClient", entityId: id, action: "soft_delete",
      summary: "Deleted exported client", label: clients[clientIndex].name,
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting client:", error)
    return NextResponse.json({ error: "Failed to delete client" }, { status: 500 })
  }
}
