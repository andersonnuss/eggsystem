const express = require('express');
const { db, transaction } = require('../db');
const { produtosComEstoque, clientesAtivos } = require('../consultas');
const { parseDinheiro, parseQuantidade, hoje, dataValida, textoOuNull, numero, dinheiro, dinheiroInput } = require('../util');
const historico = require('../historico');

const router = express.Router();

const lista = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

// Venda completa (com nome do cliente e itens) para telas e histórico
function carregarVenda(id) {
  const venda = db.prepare(`
    SELECT v.*, c.nome AS cliente, c.telefone
    FROM vendas v JOIN clientes c ON c.id = v.cliente_id
    WHERE v.id = ?
  `).get(id);
  if (!venda) return null;
  venda.itens = db.prepare(`
    SELECT i.*, p.nome AS produto, p.unidade
    FROM venda_itens i JOIN produtos p ON p.id = i.produto_id
    WHERE i.venda_id = ?
    ORDER BY i.id
  `).all(venda.id);
  return venda;
}

function retratoVenda(venda) {
  const itens = venda.itens
    .map((i) => `${numero(i.quantidade)} ${i.unidade} ${i.produto} × ${dinheiro(i.preco_unit_centavos)}`)
    .join('; ');
  return historico.retrato('venda', { ...venda, itens });
}

router.get('/', (req, res) => {
  const filtro = req.query.filtro === 'pendentes' ? 'pendentes' : 'todas';
  const where = filtro === 'pendentes' ? 'WHERE v.pago = 0' : '';
  const vendas = db.prepare(`
    SELECT v.*, c.nome AS cliente
    FROM vendas v JOIN clientes c ON c.id = v.cliente_id
    ${where}
    ORDER BY v.data DESC, v.id DESC
    LIMIT 200
  `).all();
  res.render('vendas/lista', { titulo: 'Vendas', vendas, filtro });
});

// Só as vendas do mês atual podem ser editadas, e a nova data também precisa ficar no mês atual (até hoje)
const mesAtual = () => hoje().slice(0, 7);
const editavel = (venda) => venda.data.slice(0, 7) === mesAtual();

// `venda` presente = edição: inclui cliente/produtos inativos que já estão na venda
function renderForm(res, form, erro, status = 200, venda = null) {
  const idsProdutos = new Set((form.itens || []).map((i) => Number(i.produto_id)));
  const clientes = clientesAtivos();
  if (venda && !clientes.some((c) => c.id === venda.cliente_id)) {
    clientes.push(db.prepare('SELECT * FROM clientes WHERE id = ?').get(venda.cliente_id));
  }
  res.status(status).render('vendas/form', {
    titulo: venda ? `Editar venda #${venda.id}` : 'Nova venda',
    edicao: venda ? { id: venda.id, min: `${mesAtual()}-01`, max: hoje() } : null,
    clientes,
    produtos: produtosComEstoque().filter((p) => p.ativo || idsProdutos.has(p.id)),
    form,
    erro,
  });
}

// Lê e valida o formulário (nova venda e edição). Devolve { form, itens, erro }.
function lerForm(body) {
  const produtoIds = lista(body.produto_id);
  const quantidades = lista(body.quantidade);
  const precos = lista(body.preco);

  const form = {
    cliente_id: Number(body.cliente_id),
    data: body.data,
    pago: !!body.pago,
    observacao: textoOuNull(body.observacao),
    itens: produtoIds.map((id, i) => ({ produto_id: Number(id) || '', quantidade: quantidades[i] || '', preco: precos[i] || '' })),
  };

  const itens = [];
  let erro = null;
  for (const item of form.itens) {
    if (!item.produto_id && !String(item.quantidade).trim()) continue; // linha vazia
    const produto = db.prepare('SELECT * FROM produtos WHERE id = ?').get(item.produto_id);
    const quantidade = parseQuantidade(item.quantidade);
    const preco = String(item.preco).trim() === '' ? produto?.preco_centavos : parseDinheiro(item.preco);
    if (!produto) { erro = 'Escolha o produto em todos os itens.'; break; }
    if (!(quantidade > 0)) { erro = `Quantidade inválida para ${produto.nome}.`; break; }
    if (Number.isNaN(preco)) { erro = `Preço inválido para ${produto.nome}.`; break; }
    itens.push({ produto_id: produto.id, quantidade, preco });
  }
  if (!erro && !db.prepare('SELECT 1 FROM clientes WHERE id = ?').get(form.cliente_id)) erro = 'Escolha o cliente.';
  if (!erro && !dataValida(form.data)) erro = 'Data inválida.';
  if (!erro && !itens.length) erro = 'Adicione ao menos um item.';
  if (erro && !form.itens.length) form.itens.push({ produto_id: '', quantidade: '', preco: '' });
  return { form, itens, erro };
}

const textoItem = (i) => `${numero(i.quantidade)} ${i.unidade} ${i.produto} × ${dinheiro(i.preco_unit_centavos)}`;

// O que mudou nos itens, linha a linha: incluídos, removidos e alterados (quantidade/preço).
// Itens do mesmo produto são pareados na ordem em que aparecem.
function mudancasItens(antes, depois) {
  const linhas = [];
  const restantes = [...depois];
  for (const a of antes) {
    const idx = restantes.findIndex((d) => d.produto_id === a.produto_id);
    if (idx === -1) { linhas.push(`removido: ${textoItem(a)}`); continue; }
    const [d] = restantes.splice(idx, 1);
    const partes = [];
    if (a.quantidade !== d.quantidade) partes.push(`quantidade ${numero(a.quantidade)} → ${numero(d.quantidade)} ${a.unidade}`);
    if (a.preco_unit_centavos !== d.preco_unit_centavos) partes.push(`preço ${dinheiro(a.preco_unit_centavos)} → ${dinheiro(d.preco_unit_centavos)}`);
    if (partes.length) linhas.push(`${a.produto}: ${partes.join(', ')}`);
  }
  for (const d of restantes) linhas.push(`incluído: ${textoItem(d)}`);
  return linhas;
}

router.get('/nova', (req, res) => {
  renderForm(res, {
    cliente_id: Number(req.query.cliente) || '',
    data: hoje(),
    pago: false,
    observacao: '',
    itens: [{ produto_id: '', quantidade: '', preco: '' }],
  }, null);
});

router.post('/', (req, res) => {
  const { form, itens, erro } = lerForm(req.body);
  if (erro) return renderForm(res, form, erro, 400);

  const total = itens.reduce((soma, it) => soma + Math.round(it.quantidade * it.preco), 0);
  const vendaId = transaction(() => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO vendas (cliente_id, data, total_centavos, pago, data_pagamento, observacao) VALUES (?, ?, ?, ?, ?, ?)')
      .run(form.cliente_id, form.data, total, form.pago ? 1 : 0, form.pago ? form.data : null, form.observacao);
    const inserirItem = db.prepare('INSERT INTO venda_itens (venda_id, produto_id, quantidade, preco_unit_centavos) VALUES (?, ?, ?, ?)');
    for (const it of itens) inserirItem.run(lastInsertRowid, it.produto_id, it.quantidade, it.preco);
    const venda = carregarVenda(lastInsertRowid);
    historico.registrar(req, {
      entidade: 'venda', id: venda.id, acao: 'criou',
      resumo: `Registrou a venda #${venda.id} para ${venda.cliente} (${dinheiro(venda.total_centavos)})`,
      detalhes: retratoVenda(venda),
    });
    return venda.id;
  });

  req.session.aviso = 'Venda registrada.';
  res.redirect(`/vendas/${vendaId}`);
});

router.get('/:id', (req, res, next) => {
  const venda = carregarVenda(req.params.id);
  if (!venda) return next();
  res.render('vendas/detalhe', { titulo: `Venda #${venda.id}`, venda, itens: venda.itens, editavel: editavel(venda) });
});

router.get('/:id/editar', (req, res, next) => {
  const venda = carregarVenda(req.params.id);
  if (!venda) return next();
  if (!editavel(venda)) {
    req.session.aviso = 'Só dá para editar vendas do mês atual.';
    return res.redirect(`/vendas/${venda.id}`);
  }
  renderForm(res, {
    cliente_id: venda.cliente_id,
    data: venda.data,
    pago: !!venda.pago,
    observacao: venda.observacao,
    itens: venda.itens.map((i) => ({
      produto_id: i.produto_id,
      quantidade: numero(i.quantidade),
      preco: dinheiroInput(i.preco_unit_centavos),
    })),
  }, null, 200, venda);
});

router.post('/:id/editar', (req, res, next) => {
  const antes = carregarVenda(req.params.id);
  if (!antes) return next();
  if (!editavel(antes)) {
    req.session.aviso = 'Só dá para editar vendas do mês atual.';
    return res.redirect(`/vendas/${antes.id}`);
  }
  const lido = lerForm(req.body);
  const { form, itens } = lido;
  let { erro } = lido;
  if (!erro && (form.data.slice(0, 7) !== mesAtual() || form.data > hoje())) {
    erro = 'A data precisa ser do mês atual, até hoje.';
  }
  if (erro) return renderForm(res, form, erro, 400, antes);

  const total = itens.reduce((soma, it) => soma + Math.round(it.quantidade * it.preco), 0);
  // Pagamento: continua com a data que tinha; se passou a pago agora, hoje; se voltou a "a receber", sem data
  const dataPagamento = !form.pago ? null : antes.pago ? antes.data_pagamento : hoje();

  const mudou = transaction(() => {
    db.prepare('UPDATE vendas SET cliente_id = ?, data = ?, total_centavos = ?, pago = ?, data_pagamento = ?, observacao = ? WHERE id = ?')
      .run(form.cliente_id, form.data, total, form.pago ? 1 : 0, dataPagamento, form.observacao, antes.id);
    db.prepare('DELETE FROM venda_itens WHERE venda_id = ?').run(antes.id);
    const inserirItem = db.prepare('INSERT INTO venda_itens (venda_id, produto_id, quantidade, preco_unit_centavos) VALUES (?, ?, ?, ?)');
    for (const it of itens) inserirItem.run(antes.id, it.produto_id, it.quantidade, it.preco);

    // Auditoria: campos alterados (de → para) e cada mudança nos itens
    const depois = carregarVenda(antes.id);
    const detalhes = historico.mudancas('venda', antes, { ...depois, itens: undefined }) || {}; // itens: abaixo
    const linhas = mudancasItens(antes.itens, depois.itens);
    if (linhas.length) {
      detalhes['Mudanças nos itens'] = linhas.join(' · ');
      detalhes.Itens = { de: antes.itens.map(textoItem).join('; '), para: depois.itens.map(textoItem).join('; ') };
    }
    if (!Object.keys(detalhes).length) return false;
    const valor = antes.total_centavos === depois.total_centavos
      ? dinheiro(depois.total_centavos)
      : `${dinheiro(antes.total_centavos)} → ${dinheiro(depois.total_centavos)}`;
    historico.registrar(req, {
      entidade: 'venda', id: antes.id, acao: 'alterou',
      resumo: `Editou a venda #${antes.id} de ${depois.cliente} (${valor})`,
      detalhes,
    });
    return true;
  });

  req.session.aviso = mudou ? 'Venda atualizada.' : 'Nada foi alterado.';
  res.redirect(`/vendas/${antes.id}`);
});

router.post('/:id/pagamento', (req, res, next) => {
  const venda = carregarVenda(req.params.id);
  if (!venda) return next();
  const pago = req.body.pago === '1';
  transaction(() => {
    db.prepare("UPDATE vendas SET pago = ?, data_pagamento = CASE WHEN ? THEN date('now', 'localtime') END WHERE id = ?")
      .run(pago ? 1 : 0, pago ? 1 : 0, venda.id);
    historico.registrar(req, {
      entidade: 'venda', id: venda.id, acao: 'alterou',
      resumo: `Marcou a venda #${venda.id} de ${venda.cliente} como ${pago ? 'paga' : 'a receber'}`,
      detalhes: historico.mudancas('venda', venda, { pago: pago ? 1 : 0 }),
    });
  });
  req.session.aviso = pago ? 'Venda marcada como paga.' : 'Venda marcada como a receber.';
  res.redirect(`/vendas/${venda.id}`);
});

router.post('/:id/excluir', (req, res) => {
  const venda = carregarVenda(req.params.id);
  if (venda) {
    transaction(() => {
      db.prepare('DELETE FROM vendas WHERE id = ?').run(venda.id);
      historico.registrar(req, {
        entidade: 'venda', id: venda.id, acao: 'excluiu',
        resumo: `Excluiu a venda #${venda.id} de ${venda.cliente} (${dinheiro(venda.total_centavos)})`,
        detalhes: retratoVenda(venda),
      });
    });
  }
  req.session.aviso = 'Venda excluída.';
  res.redirect('/vendas');
});

module.exports = router;
