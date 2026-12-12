import { identityCurrent } from './session.js';

const keyFor = (ticket, destination) => [ticket.id,destination];
const targetId = ticket => 'cinema_'+ticket.id;
const validOwner = (ticket, owner) => identityCurrent(owner) && ticket.characterId === owner.characterId && ticket.archiveId === owner.archiveId;

export async function getCinemaSpace(owner) {
    if (!identityCurrent(owner)) return null;
    const space = await globalThis.UvUCoupleSpaceStorage?.getSpace(owner.characterId,owner.archiveId);
    return space?.status === 'active' ? space : null;
}

export async function ticketStatus(db, ticket) {
    const rows = await Promise.all(['memory','couple'].map(destination => db.sync.get(keyFor(ticket,destination))));
    return Object.fromEntries(rows.filter(Boolean).map(row => [row.destination,row.status]));
}

export async function storeTicket(db, ticket, destinations) {
    await db.transaction('rw',db.tickets,db.sync,async () => {
        const existing = await db.tickets.get(ticket.id);
        if (!existing) await db.tickets.add(ticket);
        for (const destination of destinations) {
            if (!await db.sync.get(keyFor(ticket,destination))) {
                await db.sync.add({ ticketId:ticket.id, destination, status:'pending', targetId:targetId(ticket),
                    characterId:ticket.characterId, archiveId:ticket.archiveId, updatedAt:Date.now() });
            }
        }
    });
}

async function writeMemory(ticket, owner, current) {
    const chat = owner.chat, id = targetId(ticket);
    const matches = journal => journal.id === id && journal.cinemaSource?.ticketId === ticket.id;
    if (chat.memoryJournals?.some(matches)) return;
    if (!globalThis.dexieDB) throw new Error('日记存储未就绪');
    const row = await dexieDB.characters.get(chat.id);
    const persisted = row?.activeArchiveId === owner.archiveRef ? row : row?.archives?.find(item => item.id === owner.archiveRef)?.data;
    if (persisted?.memoryJournals?.some(matches)) return;
    if (!current()) throw new Error('角色或存档已变化');
    if (chat.memoryJournals?.some(item => item.id === id)) throw new Error('日记标识已被占用');
    await saveGeneratedJournal({ chat, chatId:chat.id, chatType:'private', archiveId:owner.archiveRef, history:chat.history, journals:chat.memoryJournals },{
        id, title:'二人影院 · '+ticket.title, content:ticket.summary,
        range:{start:0,end:0}, startMessageId:null, endMessageId:null, createdAt:ticket.endedAt,
        chatId:chat.id, chatType:'private', isFavorited:false, source:'cinema',
        memorySourceTarget:{chatId:chat.id,archiveId:owner.archiveRef},
        cinemaSource:{ticketId:ticket.id,movieId:ticket.movieId}
    });
}

export async function syncTicket(db, ticket, owner, destination, isActive) {
    const current = () => isActive() && validOwner(ticket,owner);
    if (!['memory','couple'].includes(destination) || !current()) throw new Error('请回到原角色和存档再同步');
    const k = keyFor(ticket,destination);
    const work = async () => {
        if (!current()) throw new Error('请回到原角色和存档再同步');
        const record = await db.sync.get(k);
        if (!record || record.status === 'written') return;
        try {
            await db.sync.update(k,{status:'writing',updatedAt:Date.now()});
            if (!current()) throw new Error('角色或存档已变化');
            if (destination === 'memory') await writeMemory(ticket,owner,current);
            else {
                const space = await getCinemaSpace(owner);
                if (!space || !current()) throw new Error('当前存档暂无可写入的情侣空间');
                await globalThis.UvUCoupleSpaceStorage.putCinemaTicketEvent(space.id,ticket,owner,current);
            }
            await db.sync.update(k,{status:'written',updatedAt:Date.now()});
        } catch (error) {
            await db.sync.update(k,{status:'failed',updatedAt:Date.now()});
            throw error;
        }
    };
    if (navigator.locks?.request) return navigator.locks.request('oao-cinema:'+ticket.id+':'+destination,work);
    return work();
}
