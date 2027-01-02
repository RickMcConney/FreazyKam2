// What "Group by tool" proposes for the program as it is now (ops/safeOrder), for callers
// outside React: the MCP bridge and the export check.
import { useToolpathStore, type AnyOperation } from '../store/toolpathStore'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useToolStore } from '../store/toolStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { cellKey, type Stock } from '../cam/sheets'
import { opSheet } from '../canvas/useSheets'
import { proposedOrder, type OrderContext, type OrderProposal } from '../ops/safeOrder'
import { holeJobs, isRegistrationOp } from './registrationOps'

export function orderContextNow(): OrderContext {
  const { widthMM, heightMM, thicknessMM } = useWorkpieceStore.getState()
  const stock: Stock = { widthMM, heightMM }
  const { paths } = usePathsStore.getState()
  const pathById = new Map<string, ImportedPath>(paths.map((p) => [p.id, p]))
  const jobs = holeJobs()
  return {
    paths, tools: useToolStore.getState().tools, stock, thicknessMM,
    sheetOf: (op) => cellKey(opSheet(op, pathById, stock)),
    isRegistration: (op) => isRegistrationOp(op, jobs),
  }
}

export const proposedOrderNow = (ops: AnyOperation[] = useToolpathStore.getState().operations): OrderProposal | null =>
  proposedOrder(ops, orderContextNow())
