const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const express = require('express');
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');

const app = express();
const PORT = process.env.PORT || 3000;
const STORAGE_DIR = path.join(__dirname, 'storage');
const STATUS_DIR = path.join(__dirname, 'status');
if (!fs.existsSync(STORAGE_DIR)) fs.mkdirSync(STORAGE_DIR);
if (!fs.existsSync(STATUS_DIR)) fs.mkdirSync(STATUS_DIR);

app.get('/', (req, res) => res.send('🤖 Believer MD WhatsApp Bot — Ready'));

const contactsFile = path.join(STORAGE_DIR, 'contacts.json');
let contacts = {};
try { contacts = JSON.parse(fs.readFileSync(contactsFile)); } catch(e){ contacts = {}; }
function saveContactsToDisk() { fs.writeFileSync(contactsFile, JSON.stringify(contacts,null,2)); }

function createVCF(contactsObj, filename='contacts.vcf'){
  let vcfLines=[];
  for(const id in contactsObj){
    const c = contactsObj[id];
    const name=(c.name||'').replace(/\n/g,' ');
    const number=(c.number||id).toString().replace(/[^0-9+]/g,'');
    vcfLines.push('BEGIN:VCARD');
    vcfLines.push('VERSION:3.0');
    vcfLines.push(`FN:${name}`);
    vcfLines.push(`TEL;TYPE=CELL:${number}`);
    vcfLines.push('END:VCARD');
  }
  const filepath=path.join(STORAGE_DIR,filename);
  fs.writeFileSync(filepath,vcfLines.join('\n'));
  return filepath;
}

const startTime = new Date();

const client = new Client({ authStrategy:new LocalAuth(), puppeteer:{args:['--no-sandbox','--disable-setuid-sandbox']} });

client.on('qr', qr => { qrcode.generate(qr,{small:true}); console.log('Scan QR code to link WhatsApp'); });
client.on('ready', () => console.log('✅ Believer MD ready!'));

function sleep(ms){ return new Promise(r=>setTimeout(r,ms)); }

client.on('message', async msg=>{
  try{
    const contact = await msg.getContact();
    const chat = await msg.getChat();
    if(contact && contact.id){
      const id = contact.id._serialized || contact.id;
      contacts[id] = contacts[id] || {};
      contacts[id].name = contacts[id].name || (contact.pushname || contact.name || '');
      contacts[id].number = contacts[id].number || contact.number || id.replace('@c.us','').replace('@s.whatsapp.net','');
      saveContactsToDisk();
    }
    const body = (msg.body||'').trim().toLowerCase();

    // ------------------ Commands ------------------

    if(body === '!ping'){ return msg.reply('pong'); }
    if(body === '!time'){ return msg.reply(`⏰ Current server time: ${new Date().toString()}`); }

    if(body === '!runtime'){
      const now = new Date();
      const diff = now - startTime;
      const seconds = Math.floor(diff/1000%60);
      const minutes = Math.floor(diff/1000/60%60);
      const hours = Math.floor(diff/1000/3600%24);
      const days = Math.floor(diff/1000/3600/24);
      return msg.reply(`🕒 Believer MD has been running for ${days}d ${hours}h ${minutes}m ${seconds}s`);
    }

    if(body === '!help' || body === '!commands'){
      return msg.reply(`🤖 Believer MD Commands:

Main:
!ping – Check if the bot is online
!runtime – Show uptime since last restart
!time – Show current server time

Contacts & Groups:
!tagall – Tag everyone in the group
!block <number> / !unblock <number> – Block/unblock contacts
!exportcontacts – Export saved contacts to VCF
!broadcast <message> – Send text to all contacts
!broadcastmedia – Send attached media to all contacts
!groupcast <message> – Send text to all group members

Media & Status:
!saveviewonce – Save the last view-once media manually
!savestatus – Save viewed statuses to your DM
!getstatus – Retrieve saved statuses

Maintenance:
!clearcontacts – Delete all saved contacts
!clearstatus – Delete all saved statuses
!mystorage – List saved media files
!getmedia <filename> – Retrieve specific media file

Search:
!search <query> – Return top search links online`);
    }

    // ------------------ Other Features ------------------

    if(body === '!tagall'){
      if(!chat.isGroup) return msg.reply('This command works only in groups.');
      const mentions=[];
      for(const p of chat.participants){
        try{ mentions.push(await client.getContactById(p.id._serialized)); }catch(e){}
      }
      return chat.sendMessage('Hello everyone!',{mentions});
    }

    if(body === '!exportcontacts'){
      const filepath=createVCF(contacts,'contacts_export.vcf');
      console.log('VCF saved at',filepath);
      return msg.reply('Contacts exported to server storage.');
    }

    if(body.startsWith('!block ')){
      const target = body.slice(7).trim();
      try{ const cid=target.includes('@')?target:`${target}@c.us`; const c=await client.getContactById(cid);
      if(c && c.block){ await c.block(); return msg.reply(`Blocked ${cid}`); } return msg.reply('Blocking not supported.'); }catch(e){ return msg.reply('Failed to block.'); }
    }
    if(body.startsWith('!unblock ')){
      const target = body.slice(9).trim();
      try{ const cid=target.includes('@')?target:`${target}@c.us`; const c=await client.getContactById(cid);
      if(c && c.unblock){ await c.unblock(); return msg.reply(`Unblocked ${cid}`); } return msg.reply('Unblocking not supported.'); }catch(e){ return msg.reply('Failed to unblock.'); }
    }

    if(body === '!saveviewonce'){
      if(msg.hasMedia){
        const media = await msg.downloadMedia();
        if(media){
          const buffer = Buffer.from(media.data,'base64');
          const ext = media.mimetype.split('/').pop().split(';')[0];
          const filename = path.join(STORAGE_DIR,`${msg.id._serialized}_${Date.now()}.${ext}`);
          fs.writeFileSync(filename,buffer);
          return msg.reply('View-once media saved.');
        }
      } return msg.reply('Reply to a view-once media message to save it.');
    }

    if(body === '!savestatus'){
      if(msg.hasMedia){
        const media = await msg.downloadMedia();
        const ext = media.mimetype.split('/').pop().split(';')[0];
        const filename = path.join(STATUS_DIR,`${msg.id._serialized}_${Date.now()}.${ext}`);
        fs.writeFileSync(filename,Buffer.from(media.data,'base64'));
        return msg.reply('Status saved to your DM.');
      } return msg.reply('No media found in status.');
    }

    if(body.startsWith('!broadcast ')){
      const text = msg.body.slice(11).trim();
      msg.reply('Starting broadcast... check logs for progress.');
      for(const id in contacts){
        try{ await client.sendMessage(id,text); console.log('Sent to',id); await sleep(10000); }catch(e){console.error(e);}
      }
      return;
    }

    if(body.startsWith('!groupcast ')){
      if(!chat.isGroup) return msg.reply('This command works only in groups.');
      const text = msg.body.slice(11).trim();
      for(const p of chat.participants){
        try{ await client.sendMessage(p.id._serialized,text); console.log('Sent to',p.id._serialized); await sleep(10000); }catch(e){}
      }
      return;
    }

    if(body.startsWith('!broadcastmedia')){
      if(msg.hasMedia){
        const media = await msg.downloadMedia();
        for(const id in contacts){
          try{ await client.sendMessage(id,media); console.log('Media sent to',id); await sleep(10000); }catch(e){console.error(e);}
        }
      } else return msg.reply('Reply to or attach media to broadcast.');
      return;
    }

    if(body.startsWith('!search ')){
      const query = encodeURIComponent(msg.body.slice(8).trim());
      const url = `https://www.google.com/search?q=${query}`;
      return msg.reply(`🔎 Safe search link for "${msg.body.slice(8).trim()}":\n${url}`);
    }

    // ------------------ Manual Maintenance ------------------
    if(body === '!clearcontacts'){
      contacts = {};
      saveContactsToDisk();
      return msg.reply('All saved contacts cleared.');
    }
    if(body === '!clearstatus'){
      fs.readdirSync(STATUS_DIR).forEach(f=>fs.unlinkSync(path.join(STATUS_DIR,f)));
      return msg.reply('All saved statuses deleted.');
    }
    if(body === '!mystorage'){
      const files = fs.readdirSync(STORAGE_DIR);
      return msg.reply(`Saved media files (${files.length}):\n`+files.join('\n'));
    }
    if(body.startsWith('!getmedia ')){
      const filename = msg.body.slice(10).trim();
      const filepath = path.join(STORAGE_DIR,filename);
      if(fs.existsSync(filepath)){
        await msg.reply(fs.readFileSync(filepath));
      } else return msg.reply('File not found.');
    }

    // ------------------ Unknown command handler ------------------
    return msg.reply('🤖 I didn’t understand that command.\nType !help to see the full list of available commands.');

  }catch(err){ console.error('Message handler error',err); }
});

app.listen(PORT,()=>console.log(`🌐 Web server running on port ${PORT}`));
